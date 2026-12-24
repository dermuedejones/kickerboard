import { createHash, ECDH, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { generateVAPIDKeys, sendNotification, type PushSubscription, type RequestOptions } from 'web-push'
import { queued } from './schedule.ts'
import type { Session, State, Tournament } from './types.ts'

type Sender = (subscription: PushSubscription, payload: string, options: RequestOptions) => Promise<unknown>
type Binding = { revision: string, endpoint: string, p256dh: string, auth: string }
type Reply = { status: number, body: object }

// The endpoint is browser-provided. Only permit dedicated push services, never
// arbitrary destinations or a suffix match. web-push does not follow redirects.
const services = new Set([
  'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com',
  'db5.notify.windows.com', 'bn1.notify.windows.com', 'wns2-blu2p.notify.windows.com',
  'wns2-db5p.notify.windows.com', 'wns2-by3p.notify.windows.com', 'wns2-par02p.notify.windows.com',
  'wns2-am2p.notify.windows.com', 'wns2-sg2p.notify.windows.com', 'wns2-hk2p.notify.windows.com',
])

function parseSubscription(value: unknown): PushSubscription | undefined {
  if (!value || typeof value !== 'object') return
  const { endpoint, keys, expirationTime = null } = value as Partial<PushSubscription>
  if (typeof endpoint !== 'string' || endpoint.length > 4096 || !URL.canParse(endpoint)) return
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || !services.has(url.hostname) || url.href !== endpoint ||
      url.username || url.password || url.port || url.hash || url.pathname === '/') return
  if (expirationTime !== null && (!Number.isSafeInteger(expirationTime) || expirationTime <= Date.now())) return
  if (typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string' ||
      !/^[\w-]{87}=?$/.test(keys.p256dh) || !/^[\w-]{22}(?:==)?$/.test(keys.auth)) return
  const publicKey = Buffer.from(keys.p256dh, 'base64url')
  if (publicKey[0] !== 4) return
  try {
    ECDH.convertKey(publicKey, 'prime256v1')
  } catch {
    return
  }
  return { endpoint, expirationTime, keys: { p256dh: publicKey.toString('base64url'), auth: keys.auth.slice(0, 22) } }
}

function head(t: Tournament) {
  return t.finished ? undefined : queued(t)[0]
}

export function createPush(db: DatabaseSync, send: Sender = sendNotification) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_identity (
      id INTEGER PRIMARY KEY CHECK(id = 1), publicKey TEXT NOT NULL, privateKey TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      sid TEXT PRIMARY KEY REFERENCES auth_sessions(sid) ON DELETE CASCADE,
      endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      expires INTEGER, revision TEXT UNIQUE NOT NULL
    );
  `)
  const identity = db.prepare('SELECT publicKey, privateKey FROM push_identity WHERE id = 1')
  if (!identity.get()) {
    const pair = generateVAPIDKeys()
    db.prepare('INSERT OR IGNORE INTO push_identity VALUES (1, ?, ?)').run(pair.publicKey, pair.privateKey)
  }
  const pair = identity.get() as { publicKey: string, privateKey: string }
  const subject = process.env.PUSH_SUBJECT?.trim() || 'mailto:admin@example.com'
  const active = db.prepare(`SELECT 1 FROM auth_sessions
    WHERE sid = ? AND role = 'player' AND playerId = ? AND expires > ?`)
  const find = db.prepare('SELECT revision, endpoint, p256dh, auth FROM push_subscriptions WHERE sid = ?')
  const occupied = db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint = ? AND sid <> ?')
  const save = db.prepare(`INSERT INTO push_subscriptions (sid, endpoint, p256dh, auth, expires, revision)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (sid) DO UPDATE SET endpoint = excluded.endpoint,
    p256dh = excluded.p256dh, auth = excluded.auth, expires = excluded.expires, revision = excluded.revision`)
  const remove = db.prepare('DELETE FROM push_subscriptions WHERE sid = ?')
  const expire = db.prepare('DELETE FROM push_subscriptions WHERE revision = ?')
  const orphaned = db.prepare(`DELETE FROM push_subscriptions WHERE expires <= ? OR NOT EXISTS (
    SELECT 1 FROM auth_sessions a WHERE a.sid = push_subscriptions.sid AND a.role = 'player' AND a.expires > ?
  )`)
  const recipients = db.prepare(`SELECT s.revision, s.endpoint, s.p256dh, s.auth
    FROM push_subscriptions s JOIN auth_sessions a ON a.sid = s.sid
    WHERE a.playerId = ? AND a.role = 'player' AND a.expires > ? AND (s.expires IS NULL OR s.expires > ?)`)

  const nextTest = new Map<string, number>()
  function prune() {
    const now = Date.now()
    orphaned.run(now, now)
    for (const [sid, until] of nextTest) if (until <= now) nextTest.delete(sid)
  }
  prune()

  function authorize(session: Session, sid: string): Reply | undefined {
    if (!session.playerId || (session.admin && !session.canAdmin) || session.pending
      || !active.get(sid, session.playerId, Date.now())) {
      return { status: 403, body: { error: 'Bitte verbinde zuerst dein Spielerprofil.' } }
    }
    prune()
  }

  function handle(method: string, body: Record<string, unknown>, session: Session, sid: string): Reply {
    const denied = authorize(session, sid)
    if (denied) return denied
    if (method === 'POST') {
      const sub = parseSubscription(body?.subscription)
      if (!sub) return { status: 400, body: { error: 'Ungültiges oder nicht unterstütztes Push-Abonnement.' } }
      if (occupied.get(sub.endpoint, sid)) {
        return { status: 409, body: { error: 'Dieses Gerät ist bereits mit einem anderen Profil verbunden.' } }
      }
      save.run(sid, sub.endpoint, sub.keys.p256dh, sub.keys.auth, sub.expirationTime ?? null, randomUUID())
    } else if (method === 'DELETE') {
      remove.run(sid)
    } else if (method !== 'GET') {
      return { status: 405, body: { error: 'Methode nicht erlaubt.' } }
    }
    return { status: 200, body: { publicKey: pair.publicKey, subscribed: !!find.get(sid) } }
  }

  async function deliver(binding: Binding, payload: string, topic: string) {
    const { endpoint, p256dh, auth, revision } = binding
    try {
      await send({ endpoint, keys: { p256dh, auth } }, payload, {
        vapidDetails: { ...pair, subject }, TTL: 60, timeout: 6000, urgency: 'high', topic,
      })
      // web-push resolves only for 2xx responses from the provider.
      return 'accepted'
    } catch (error) {
      // Only remove permanently expired endpoints. A late response must never
      // remove a replacement registration or access a database after shutdown.
      const status = (error as { statusCode?: number } | null)?.statusCode
      if (status === 404 || status === 410) {
        if (db.isOpen) expire.run(revision)
        return 'expired'
      }
      return 'failed'
    }
  }

  async function test(session: Session, sid: string): Promise<Reply> {
    const denied = authorize(session, sid)
    if (denied) return denied
    const binding = find.get(sid) as Binding | undefined
    if (!binding || !parseSubscription({ endpoint: binding.endpoint, keys: binding })) {
      return { status: 409, body: { error: 'Bitte aktiviere Push auf diesem Gerät.' } }
    }
    if (nextTest.has(sid)) {
      return { status: 429, body: { error: 'Bitte warte 15 Sekunden bis zum nächsten Test.' } }
    }
    nextTest.set(sid, Date.now() + 15_000)
    const result = await deliver(binding, JSON.stringify({
      type: 'test', title: 'Kickerboard', body: 'Push funktioniert auf diesem Gerät.',
    }), 'kickerboard-test')
    if (result === 'accepted') return { status: 200, body: { accepted: true } }
    if (result === 'expired') {
      return { status: 410, body: { error: 'Das Push-Abonnement ist abgelaufen. Aktiviere Push erneut.' } }
    }
    return { status: 502, body: { error: 'Push-Test fehlgeschlagen. Prüfe die Internetverbindung und versuche es erneut.' } }
  }

  let lastVersion = -1
  async function update(before: State, after: State) {
    if (!db.isOpen || (after.version > before.version && after.version === lastVersion)) return
    lastVersion = after.version
    prune()
    const previous = new Map(before.tournaments.map(t => [t.id, head(t)]))
    const jobs: Promise<unknown>[] = []
    for (const t of after.tournaments) {
      const match = head(t)
      if (!match) continue
      const old = previous.get(t.id)
      const alreadyCalled = new Set(old?.id === match.id ? [...old.a, ...old.b] : [])
      const topic = createHash('sha256').update(t.id).digest('base64url').slice(0, 32)
      for (const playerId of new Set([...match.a, ...match.b])) {
        if (alreadyCalled.has(playerId) || !t.players.includes(playerId) || t.paused?.includes(playerId)) continue
        const now = Date.now()
        const payload = JSON.stringify({
          title: 'Du bist dran!', body: `${t.name} · Dein Spiel ist jetzt an der Reihe.`,
          tournamentId: t.id, matchId: match.id, playerId,
        })
        for (const binding of recipients.all(playerId, now, now) as Binding[]) {
          jobs.push(deliver(binding, payload, topic))
        }
      }
    }
    await Promise.allSettled(jobs)
  }

  return { handle, prune, update, test }
}
