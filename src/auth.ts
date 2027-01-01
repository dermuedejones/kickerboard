import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { demoId } from './seed.ts'
import { effectiveRights, permissionKeys, type Permission } from './permissions.ts'
import type { Session, State } from './types.ts'

const day = 86_400_000
const adminLinkLifetime = 15 * 60_000
// Existing databases require a non-null expiry. The API uses null for permanent links.
const noExpiry = Number.MAX_SAFE_INTEGER
const secret = () => randomBytes(32).toString('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest()
const routes = new Set([
  'admin', 'claim', 'cancel', 'resolve', 'link', 'show-link', 'revoke-link', 'redeem', 'logout',
  'admin-link', 'redeem-admin', 'admin-mode', 'revoke-admin', 'permissions',
  'owner-qr', 'redeem-owner-qr', 'revoke-owner-qr',
])

type Role = 'admin' | 'player' | 'pending' | 'approved'
type Grant = { role: Role, playerId: string | null }

// Only known, unique rights are accepted. Stable order makes comparisons
// independent of the order in which the options were selected.
function permissionList(input:unknown): Permission[] | undefined {
  if (!Array.isArray(input) || input.length > permissionKeys.length) return
  const keys = permissionKeys.filter(key => input.includes(key))
  if (keys.length === input.length) return effectiveRights(keys)
}

export function createAuth(db: DatabaseSync, adminKey: string) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      sid TEXT PRIMARY KEY, role TEXT NOT NULL, playerId TEXT,
      requestId TEXT UNIQUE, note TEXT, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_links (
      playerId TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL,
      nonce TEXT, authority TEXT
    );
    CREATE TABLE IF NOT EXISTS auth_site_welcomes (playerId TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE IF NOT EXISTS auth_admin_links (
      playerId TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL, authority TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_admin_grants (
      sid TEXT PRIMARY KEY REFERENCES auth_sessions(sid) ON DELETE CASCADE,
      authority TEXT NOT NULL, enabled INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_owner_qr (
      slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT NOT NULL, authority TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_owner_qr_sessions (
      sid TEXT PRIMARY KEY REFERENCES auth_sessions(sid) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS auth_player_permissions (
      playerId TEXT PRIMARY KEY NOT NULL, permissions TEXT NOT NULL, authority TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS forget_admin_invitation AFTER DELETE ON auth_sessions
    WHEN OLD.role = 'player' BEGIN
      DELETE FROM auth_admin_links WHERE playerId = OLD.playerId;
    END;
  `)

  // Old rows remain single-use with their original expiration.
  const columns = db.prepare('PRAGMA table_info(auth_links)').all().map(row => row.name)
  for (const column of ['nonce', 'authority']) {
    if (!columns.includes(column)) db.exec(`ALTER TABLE auth_links ADD COLUMN ${column} TEXT`)
  }
  const key = digest(adminKey)
  const enabled = !!adminKey.trim()
  const authority = createHmac('sha256', key).update('kickerboard:delegation').digest('hex')
  db.prepare('DELETE FROM auth_links WHERE authority <> ?').run(authority)
  db.prepare('DELETE FROM auth_admin_links WHERE authority <> ?').run(authority)
  db.prepare('DELETE FROM auth_admin_grants WHERE authority <> ?').run(authority)
  db.prepare('DELETE FROM auth_player_permissions WHERE authority <> ?').run(authority)
  // One reusable owner QR for every advertised address. A separate credential
  // keeps the permanent server key off the client and makes the QR revocable.
  const ownerQr = db.prepare('SELECT id FROM auth_owner_qr WHERE slot=1 AND authority=?')
  const qrSession = db.prepare('SELECT 1 FROM auth_owner_qr_sessions WHERE sid=?')
  function ownerQrToken(id:string) {
    return createHmac('sha256',key).update('kickerboard:owner-qr:'+id).digest('base64url')
  }
  function clearOwnerQr() {
    db.exec(`DELETE FROM auth_sessions WHERE sid IN (SELECT sid FROM auth_owner_qr_sessions);
      DELETE FROM auth_owner_qr_sessions;
      DELETE FROM auth_owner_qr;`)
  }
  if (db.prepare('SELECT 1 FROM auth_owner_qr WHERE authority <> ?').get(authority)) atomic(clearOwnerQr)
  const issued = new WeakMap<IncomingMessage, string>()
  const failures = new Map<string, { count: number, until: number }>()
  const lookup = db.prepare('SELECT role, playerId FROM auth_sessions WHERE sid = ? AND expires > ?')
  const revoke = db.prepare('DELETE FROM auth_sessions WHERE sid = ?')
  const insert = db.prepare('INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?, ?)')
  const forgetRecovery = db.prepare('DELETE FROM auth_links WHERE playerId = ? AND nonce IS NULL')
  const forgetAdminLink = db.prepare('DELETE FROM auth_admin_links WHERE playerId = ?')
  const delegated = db.prepare('SELECT enabled FROM auth_admin_grants WHERE sid = ? AND authority = ?')
  const ownPermissions = db.prepare('SELECT permissions FROM auth_player_permissions WHERE playerId = ? AND authority = ?')
  const grants = db.prepare('SELECT playerId, permissions FROM auth_player_permissions WHERE authority = ? ORDER BY playerId')
  const access = db.prepare(`
    SELECT playerId, MAX(active) AS active, MAX(pendingUntil) AS pendingUntil FROM (
      SELECT s.playerId, 1 AS active, NULL AS pendingUntil FROM auth_admin_grants g
      JOIN auth_sessions s ON g.sid = s.sid
      WHERE g.authority = ? AND s.role = 'player' AND s.expires > ?
      UNION ALL
      SELECT playerId, 0, expires FROM auth_admin_links WHERE authority = ? AND expires > ?
    ) GROUP BY playerId ORDER BY playerId`)
  let nextSweep = 0

  // A QR code can be shown again without storing the login credential in SQLite.
  function playerLink(playerId: string, nonce: string) {
    return createHmac('sha256', key).update('kickerboard:player-link:' + playerId + ':' + nonce).digest('base64url')
  }

  // Changing the admin key also invalidates existing admin cookies. Player devices
  // remain connected across server restarts. The database never receives raw tokens.
  function sessionId(token: string) {
    return token.startsWith('a.')
      ? createHmac('sha256', key).update(token).digest('hex')
      : digest(token).toString('hex')
  }

  // Browsers send HTTP cookies over HTTPS too and refuse to replace a
  // Secure cookie from HTTP. Keep the two Pi2help routes independent.
  // Existing standalone HTTPS installations retain their cookie names.
  function secureProxy(req:IncomingMessage) {
    const host = req.headers['x-forwarded-host']
    return req.headers['x-forwarded-proto'] === 'https' && typeof host === 'string' &&
      /^[a-z0-9-]{1,63}\.home\.arpa(?::443)?$/i.test(host) &&
      ['::1','::ffff:127.0.0.1','127.0.0.1'].includes(req.socket?.remoteAddress ?? '')
  }

  function current(req: IncomingMessage) {
    const fresh = issued.get(req)
    if (fresh) return fresh
    const cookies = req.headers.cookie
    const secure = secureProxy(req)
    const login = cookies?.match(secure ? /(?:^|;\s*)__Host-kicker_session=([^;]+)/ : /(?:^|;\s*)kicker_session=([^;]+)/)?.[1]
    if (login) return sessionId(login)
    const guest = cookies?.match(secure ? /(?:^|;\s*)__Host-kicker_guest=([^;]+)/ : /(?:^|;\s*)kicker_guest=([^;]+)/)?.[1]
    return guest ? 'guest:' + digest(guest).toString('hex') : ''
  }

  function setCookie(req:IncomingMessage, res:ServerResponse, name:string, token:string, lifetime:number) {
    if (secureProxy(req)) name = '__Host-' + name
    const https = (req.socket && 'encrypted' in req.socket && req.socket.encrypted)
      || req.headers['x-forwarded-proto'] === 'https'
    res.setHeader('Set-Cookie', `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetime / 1000}${https ? '; Secure' : ''}`)
  }

  function rotate(req: IncomingMessage, res: ServerResponse, role?: Role,
    playerId: string | null = null, note: string | null = null) {
    const old = current(req)
    if (old) revoke.run(old)
    const token = (role === 'admin' ? 'a.' : '') + secret()
    const sid = sessionId(token)
    const lifetime = role === 'admin' || role === 'pending' ? day : 30 * day
    if (role) insert.run(sid, role, playerId, role === 'pending' ? randomUUID() : null, note, Date.now() + lifetime)
    issued.set(req, sid)
    setCookie(req, res, 'kicker_session', role ? token : '', role ? lifetime : 0)
  }

  function atomic(action: () => void) {
    db.exec('SAVEPOINT auth_change')
    try {
      action()
      db.exec('RELEASE auth_change')
    } catch (error) {
      db.exec('ROLLBACK TO auth_change; RELEASE auth_change')
      throw error
    }
  }

  function prune(state: State) {
    const roster = JSON.stringify(state.players.map(p => p.id))
    for (const table of ['auth_sessions', 'auth_links', 'auth_admin_links']) {
      db.prepare(`DELETE FROM ${table} WHERE expires <= ?
        OR (playerId IS NOT NULL AND playerId NOT IN (SELECT value FROM json_each(?)))`)
        .run(Date.now(), roster)
    }
    db.prepare('DELETE FROM auth_site_welcomes WHERE playerId NOT IN (SELECT value FROM json_each(?))').run(roster)
    db.prepare('DELETE FROM auth_player_permissions WHERE playerId NOT IN (SELECT value FROM json_each(?))').run(roster)
  }

  function qrWelcome(state: State, playerId: string) {
    // The welcome belongs to the profile, independent of devices, links and memberships.
    if (!db.prepare('INSERT OR IGNORE INTO auth_site_welcomes (playerId) VALUES (?)').run(playerId).changes) return
    const active = state.tournaments.filter(t => !t.finished && t.players.includes(playerId))
    return { playerId, tournamentId: (active.find(t => t.id !== demoId) ?? active[0])?.id }
  }

  function identify(req: IncomingMessage, res: ServerResponse, state: State): Session {
    const now = Date.now()
    if (now >= nextSweep) {
      prune(state)
      for (const [ip, entry] of failures) if (entry.until <= now) failures.delete(ip)
      nextSweep = now + 60_000
    }
    const session: Session = { admin: false, playerId: null, pending: null, requests: [] }
    const sid = current(req)
    if (!sid) {
      // Guest IDs track reactions and posts only. A delayed response from
      // another tab must never overwrite a login that has since completed.
      const token = secret()
      issued.set(req, 'guest:' + digest(token).toString('hex'))
      setCookie(req, res, 'kicker_guest', token, 30 * day)
      return session
    }
    if (sid.startsWith('guest:')) return session
    const grant = lookup.get(sid, now) as Grant | undefined
    if (!grant) return session
    if (grant.role === 'admin') {
      session.admin = true
      const entries = access.all(authority, now, authority, now)
      if (entries.length) session.adminAccess = entries.map(row => ({
        playerId: String(row.playerId), active: !!row.active, pending: !!row.pendingUntil,
        ...(row.pendingUntil ? {pendingUntil:Number(row.pendingUntil)} : {}),
      }))
    } else if (grant.playerId && state.players.some(p => p.id === grant.playerId)) {
      if (grant.role === 'pending') session.pending = grant.playerId
      else {
        // The approving admin cannot set another device's cookie. Exchange the
        // one-time approval on that device's next request, before granting access.
        if (grant.role === 'approved') atomic(() => rotate(req, res, 'player', grant.playerId))
        session.playerId = grant.playerId
        const rights = ownPermissions.get(grant.playerId, authority)
        if (rights) session.permissions = JSON.parse(String(rights.permissions))
        const access = delegated.get(current(req), authority)
        if (access) {
          session.canAdmin = true
          session.admin = !!access.enabled
        }
      }
    }
    if (session.admin) {
      const entries = grants.all(authority)
      if (entries.length) session.permissionGrants = entries.map(row => ({
        playerId: String(row.playerId), permissions: JSON.parse(String(row.permissions)),
      }))
      session.requests = db.prepare(`SELECT requestId AS id, playerId, note FROM auth_sessions
        WHERE role = 'pending' AND expires > ? ORDER BY rowid`).all(now) as Session['requests']
    }
    return session
  }

  function bind(req: IncomingMessage, res: ServerResponse, playerId: string, discardInvitation = false) {
    atomic(() => {
      db.prepare('DELETE FROM auth_sessions WHERE playerId = ?').run(playerId)
      forgetRecovery.run(playerId)
      if (discardInvitation) forgetAdminLink.run(playerId)
      rotate(req, res, 'player', playerId)
    })
  }

  function handle(path: string, req: IncomingMessage, res: ServerResponse,
    body: unknown, state: State, session: Session): boolean {
    const action = path.slice('/api/auth/'.length)
    if (!path.startsWith('/api/auth/') || !routes.has(action)) return false
    function send(status = 200, result: object | string = { ok: true }) {
      res.statusCode = status
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(typeof result === 'string' ? { error: result } : result))
      return true
    }
    if (req.method !== 'POST') return send(405, 'Bitte POST verwenden.')
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, 'Ungültige Anfrage.')
    const input = body as Record<string, unknown>
    const { playerId, id, note = '', approve, token } = input
    const now = Date.now()
    const member = (value: unknown) => state.players.some(p => p.id === value)
    if (['resolve', 'link', 'show-link', 'revoke-link'].includes(action) && !session.admin) {
      return send(403, 'Nur die Turnierleitung kann Zugänge freigeben.')
    }
    if (action === 'owner-qr' || action === 'revoke-owner-qr') {
      if (!enabled || !session.admin || session.playerId || lookup.get(current(req),now)?.role !== 'admin')
        return send(403, 'Nur die Hauptleitung darf diesen QR-Code verwalten.')
      const fromQr = !!qrSession.get(current(req))
      if (action === 'revoke-owner-qr') {
        let revoked = false
        atomic(() => {
          if (typeof id !== 'string' || ownerQr.get(authority)?.id !== id) return
          clearOwnerQr()
          revoked = true
        })
        if (!revoked) return send(409, 'Dieser QR-Code ist nicht mehr aktiv.')
        if (fromQr) setCookie(req,res,'kicker_session','',0)
        return send()
      }
      if (input.statusOnly === true) return send(200,{id:ownerQr.get(authority)?.id ?? null,fromQr})
      db.prepare('INSERT OR IGNORE INTO auth_owner_qr (slot,id,authority) VALUES (1,?,?)').run(randomUUID(),authority)
      const qrId = String(ownerQr.get(authority)!.id)
      return send(200,{id:qrId,token:ownerQrToken(qrId),fromQr})
    } else if (action === 'redeem-owner-qr') {
      const qr = ownerQr.get(authority)
      if (!enabled || !qr || typeof token !== 'string' ||
          !timingSafeEqual(digest(token),digest(ownerQrToken(String(qr.id))))) {
        return send(410, 'Der Admin-QR-Code ist ungültig oder wurde widerrufen.')
      }
      if (session.playerId && input.confirmSwitch !== true)
        return send(409, 'Die Hauptleitung ersetzt deinen Spielerzugang in allen Tabs dieses Browsers. Für beides gleichzeitig nutze einen persönlichen Admin-Link oder ein separates Browserprofil.')
      // Scanning on a device already signed in via the original admin link
      // must not turn its independent session into a QR-derived session.
      if (session.admin && !session.playerId) return send()
      atomic(() => {
        rotate(req,res,'admin')
        db.prepare('INSERT INTO auth_owner_qr_sessions (sid) VALUES (?)').run(current(req))
      })
    } else if (action === 'permissions') {
      if (!session.admin || playerId === session.playerId) {
        return send(403, 'Nur die Turnierleitung darf die Rechte anderer Spieler ändern.')
      }
      if (typeof playerId !== 'string' || !member(playerId)) return send(404, 'Spieler nicht gefunden.')
      const permissions = permissionList(input.permissions)
      const previous = permissionList(input.previous)
      if (!permissions || !previous || Object.keys(input).some(k => !['playerId','permissions','previous'].includes(k))) {
        return send(400, 'Ungültige Rechteauswahl.')
      }
      // These profile grants are independent of session-bound admin access
      // and the public tournament state. Compare before writing to avoid
      // restoring rights revoked by another admin while the editor was open.
      let stale = false
      atomic(() => {
        const before = ownPermissions.get(playerId, authority)?.permissions ?? '[]'
        if (before !== JSON.stringify(previous)) {
          stale = true
          return
        }
        if (permissions.length) {
          db.prepare('INSERT OR REPLACE INTO auth_player_permissions (playerId, permissions, authority) VALUES (?, ?, ?)')
            .run(playerId, JSON.stringify(permissions), authority)
        } else {
          db.prepare('DELETE FROM auth_player_permissions WHERE playerId = ?').run(playerId)
        }
      })
      if (stale) return send(409, 'Die Rechte wurden inzwischen geändert. Öffne die Rechteverwaltung erneut.')
    } else if (action === 'admin-link' || action === 'revoke-admin') {
      if (!session.admin || session.playerId) return send(403, 'Nur die Hauptleitung darf Admin-Zugänge verwalten.')
      if (typeof playerId !== 'string' || !member(playerId)) return send(404, 'Spieler nicht gefunden.')
      if (action === 'admin-link') {
        const link = secret()
        db.prepare('INSERT OR REPLACE INTO auth_admin_links VALUES (?, ?, ?, ?)')
          .run(playerId, digest(link).toString('hex'), now + adminLinkLifetime, authority)
        return send(200, { token: link, expiresAt: now + adminLinkLifetime })
      }
      atomic(() => {
        forgetAdminLink.run(playerId)
        db.prepare('DELETE FROM auth_admin_grants WHERE sid IN (SELECT sid FROM auth_sessions WHERE playerId = ?)').run(playerId)
      })
    } else if (action === 'redeem-admin') {
      const wrongProfile = 'Öffne den Admin-Link in dem Browser, in dem das richtige Spielerprofil bereits bestätigt ist.'
      if (!session.playerId || session.pending) return send(403, wrongProfile)
      if (typeof token !== 'string') return send(400, 'Ungültiger Admin-Link.')
      const hash = digest(token).toString('hex')
      const link = db.prepare('SELECT playerId FROM auth_admin_links WHERE digest = ? AND authority = ? AND expires > ?')
        .get(hash, authority, now)
      const expired = 'Der Admin-Link ist ungültig oder abgelaufen.'
      if (!link) return send(410, expired)
      if (link.playerId !== session.playerId || !member(link.playerId)) return send(403, wrongProfile)
      const sid = current(req)
      const player = lookup.get(sid, now)
      if (player?.role !== 'player' || player.playerId !== link.playerId) return send(403, wrongProfile)
      // Grant additional rights to the existing session. Keep its cookie, expiry
      // and push subscription intact, and consume the invitation exactly once.
      let consumed = false
      atomic(() => {
        consumed = !!db.prepare('DELETE FROM auth_admin_links WHERE digest = ? AND authority = ?').run(hash, authority).changes
        if (consumed) db.prepare('INSERT OR REPLACE INTO auth_admin_grants VALUES (?, ?, 1)').run(sid, authority)
      })
      if (!consumed) return send(410, expired)
    } else if (action === 'admin-mode') {
      if (!session.playerId || !session.canAdmin) return send(403, 'Kein Admin-Zugang für dieses Gerät.')
      if (typeof input.enabled !== 'boolean') return send(400, 'Ungültige Modusauswahl.')
      const result = db.prepare('UPDATE auth_admin_grants SET enabled = ? WHERE sid = ? AND authority = ?')
        .run(Number(input.enabled), current(req), authority)
      if (!result.changes) return send(403, 'Der Admin-Zugang ist nicht mehr aktiv.')
    } else if (action === 'admin') {
      if (input.verifyOnly === true && (!session.admin || session.playerId)) {
        return send(403, 'Nur die Hauptleitung darf den Admin-Link prüfen.')
      }
      const ip = req.socket?.remoteAddress ?? 'local'
      const attempts = failures.get(ip)
      const window = attempts && attempts.until > now ? attempts : { count: 0, until: now + 60_000 }
      if (window.count >= 10) return send(429, 'Zu viele Versuche. Bitte warte eine Minute.')
      if (!enabled || typeof input.key !== 'string' || !timingSafeEqual(key, digest(input.key))) {
        window.count++
        failures.set(ip, window)
        return send(403, 'Der Admin-Schlüssel ist ungültig.')
      }
      failures.delete(ip)
      // Check a pasted startup URL without rotating or extending the current session.
      if (input.verifyOnly === true) return send(200, { ok:true })
      if (session.playerId && input.confirmSwitch !== true) {
        return send(409, 'Die Hauptleitung ersetzt deinen Spielerzugang in allen Tabs dieses Browsers. Für beides gleichzeitig nutze einen persönlichen Admin-Link oder ein separates Browserprofil.')
      }
      rotate(req, res, 'admin')
    } else if (action === 'claim') {
      if (session.admin || session.playerId || session.pending) return send(409, 'Es besteht bereits ein Zugang oder eine Anfrage.')
      if (typeof playerId !== 'string' || !member(playerId)) return send(404, 'Spieler nicht gefunden.')
      if (typeof note !== 'string' || note.length > 160) return send(400, 'Bitte höchstens 160 Zeichen eingeben.')
      rotate(req, res, 'pending', playerId, note.trim())
    } else if (action === 'cancel') {
      if (session.pending) rotate(req, res)
    } else if (action === 'resolve') {
      if (typeof id !== 'string' || typeof approve !== 'boolean') return send(400, 'Ungültige Antwort.')
      const request = db.prepare(`SELECT playerId FROM auth_sessions
        WHERE requestId = ? AND role = 'pending' AND expires > ?`).get(id, now)
      if (!request || !member(request.playerId)) return send(409, 'Diese Anfrage ist nicht mehr offen.')
      if (approve) {
        atomic(() => {
          db.prepare('DELETE FROM auth_sessions WHERE playerId = ? AND requestId IS NOT ?').run(request.playerId, id)
          forgetRecovery.run(request.playerId)
          if (session.playerId) forgetAdminLink.run(request.playerId)
          db.prepare(`UPDATE auth_sessions SET role = 'approved', requestId = NULL, note = NULL,
            expires = ? WHERE requestId = ?`).run(now + day, id)
        })
      } else {
        db.prepare('DELETE FROM auth_sessions WHERE requestId = ?').run(id)
      }
    } else if (action === 'link' || action === 'show-link' || action === 'revoke-link') {
      if (typeof playerId !== 'string' || !member(playerId)) return send(404, 'Spieler nicht gefunden.')
      if (action === 'revoke-link') {
        db.prepare('DELETE FROM auth_links WHERE playerId = ?').run(playerId)
        return send()
      }
      if (action === 'show-link') {
        if (input.statusOnly !== undefined && typeof input.statusOnly !== 'boolean') return send(400, 'Ungültige Anfrage.')
        const row = db.prepare(`SELECT nonce, expires FROM auth_links
          WHERE playerId = ? AND nonce IS NOT NULL AND authority = ? AND expires > ?`).get(playerId, authority, now)
        const expiresAt = row && row.expires !== noExpiry ? Number(row.expires) : null
        if (input.statusOnly) return send(200, { active: !!row, expiresAt })
        return send(200, { token: row ? playerLink(playerId, String(row.nonce)) : null, expiresAt })
      }
      const { lifetime } = input
      if (lifetime !== undefined && lifetime !== '24h' && lifetime !== 'forever') {
        return send(400, 'Ungültige Gültigkeitsdauer für den Spielerlink.')
      }
      const expires = lifetime === 'forever' ? noExpiry : now + day
      const nonce = lifetime === undefined ? null : secret()
      const link = nonce ? playerLink(playerId, nonce) : secret()
      const hash = (!nonce && session.playerId ? 'delegate:' : '') + digest(link).toString('hex')
      db.prepare('INSERT OR REPLACE INTO auth_links (playerId, digest, expires, nonce, authority) VALUES (?, ?, ?, ?, ?)')
        .run(playerId, hash, expires, nonce, authority)
      return send(200, nonce ? { token: link, expiresAt: expires === noExpiry ? null : expires } : { token: link })
    } else if (action === 'redeem') {
      if (typeof token !== 'string') return send(400, 'Ungültiger Link.')
      const hash = digest(token).toString('hex')
      const link = db.prepare('SELECT playerId, digest, nonce FROM auth_links WHERE digest IN (?, ?) AND expires > ?')
        .get(hash, 'delegate:' + hash, now)
      if (!link || !member(link.playerId)) return send(410, 'Der Link ist ungültig oder abgelaufen.')
      const reusable = link.nonce !== null
      const target = link.playerId as string
      if (!reusable || session.playerId !== target) {
        if ((session.admin || session.canAdmin) && input.confirmSwitch !== true) {
          return send(409, 'Dieser Spielerlink beendet deinen Admin-Zugang in allen Tabs dieses Browsers. Öffne den Link in einem anderen Browserprofil, wenn du den Zugang behalten möchtest.')
        }
        if (reusable && session.playerId && input.confirmSwitch !== true) {
          return send(409, 'Dieser Link wechselt dein Spielerprofil in allen Tabs dieses Browsers. Möchtest du das Profil wechseln?')
        }
        // Delegates can display every reusable link. None may transfer an
        // outstanding invitation when signing in a different device.
        bind(req, res, target, reusable || link.digest !== hash)
      }
      if (reusable && input.welcome === true) return send(200, { ok: true, welcome: qrWelcome(state, target) })
    } else if (action === 'logout') {
      rotate(req, res)
    }
    return send()
  }

  // Telegram links never mint browser credentials. Re-read the original
  // session and profile permissions before each command or notification.
  function linkedSession(sid:string):Session|undefined {
    const grant = lookup.get(sid,Date.now()) as Grant|undefined
    if (!grant || (grant.role!=='player' && grant.role!=='admin')) return
    const result:Session={admin:grant.role==='admin',playerId:grant.playerId,pending:null,requests:[]}
    if (grant.playerId) {
      const rights=ownPermissions.get(grant.playerId,authority)
      if (rights) result.permissions=JSON.parse(String(rights.permissions))
    }
    return result
  }
  return { identify, handle, prune, bind, current, linkedSession }
}
