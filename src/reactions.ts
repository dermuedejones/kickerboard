import { gameRounds } from './schedule.ts'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { emojis, type Emoji, type ReactionItem, type ReactionKind } from './emoji.ts'
import type { Session, State, Tournament } from './types.ts'

type Result = { status: number, body: object, etag?: string }
type Count = { kind: ReactionKind, id: string, emoji: Emoji, amount: number, own: number }
const failure = (status: number, error: string): Result => ({ status, body: { error } })

function aggregate(rows: Count[]) {
  const items: ReactionItem[] = []
  for (const { kind, id, emoji, amount, own } of rows) {
    let item = items.at(-1)
    if (!item || item.kind !== kind || item.id !== id) {
      item = { kind, id, counts: {}, mine: null }
      items.push(item)
    }
    item.counts[emoji] = amount
    if (own) item.mine = emoji
  }
  return items
}

export function createReactions(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reactions (
      tournamentId TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
      actor TEXT NOT NULL, emoji TEXT NOT NULL,
      PRIMARY KEY (tournamentId, kind, id, actor)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS tournament_reactions ON reactions(id, emoji) WHERE kind = 'tournament';
    CREATE TABLE IF NOT EXISTS reaction_changes (
      tournamentId TEXT NOT NULL, actor TEXT NOT NULL, createdAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reaction_versions (
      tournamentId TEXT PRIMARY KEY, version TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS forget_gallery_reactions AFTER DELETE ON gallery BEGIN
      DELETE FROM reactions WHERE tournamentId = OLD.tournamentId AND kind = OLD.kind AND id = OLD.id;
    END;
  `)
  // Each set replaces a row. SQL triggers cover both those writes and removals
  // from outside this module. The empty key tracks the tournament overview.
  for (const [action, row] of [['INSERT', 'NEW'], ['DELETE', 'OLD']]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS reaction_${action} AFTER ${action} ON reactions BEGIN
      INSERT OR REPLACE INTO reaction_versions VALUES (${row}.tournamentId, hex(randomblob(16)));
      INSERT OR REPLACE INTO reaction_versions SELECT '', hex(randomblob(16)) WHERE ${row}.kind = 'tournament';
    END;`)
  }
  const version = db.prepare('SELECT version FROM reaction_versions WHERE tournamentId = ?')
  const salt = randomUUID()
  const counts = (filter: string) => db.prepare(`SELECT kind, id, emoji, COUNT(*) AS amount, MAX(actor = ?) AS own
    FROM reactions WHERE ${filter} GROUP BY kind, id, emoji ORDER BY kind, id, emoji`)
  const detail = counts('tournamentId = ?')
  const overview = counts("kind = 'tournament' AND tournamentId IN (SELECT value FROM json_each(?))")
  const galleryItem = db.prepare('SELECT 1 FROM gallery WHERE tournamentId = ? AND kind = ? AND id = ?')
  const mine = db.prepare('SELECT emoji FROM reactions WHERE tournamentId = ? AND kind = ? AND id = ? AND actor = ?')
  const set = db.prepare('INSERT OR REPLACE INTO reactions VALUES (?, ?, ?, ?, ?)')
  const remove = db.prepare('DELETE FROM reactions WHERE tournamentId = ? AND kind = ? AND id = ? AND actor = ?')
  const expire = db.prepare('DELETE FROM reaction_changes WHERE createdAt <= ?')
  const record = db.prepare('INSERT INTO reaction_changes VALUES (?, ?, ?)')
  const rate = db.prepare(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE actor = ?) AS own,
    COUNT(*) FILTER (WHERE actor LIKE 'guest:%') AS guests FROM reaction_changes`)
  const capacity = db.prepare(`SELECT (SELECT COUNT(*) FROM reactions) AS total, COUNT(*) AS local,
    COUNT(*) FILTER (WHERE actor LIKE 'guest:%') AS guests FROM reactions WHERE tournamentId = ?`)

  function prune(state: State) {
    const ids = JSON.stringify(state.tournaments.map(t => t.id))
    const players = JSON.stringify(state.players.map(p => 'player:' + p.id))
    for (const table of ['reactions', 'reaction_changes']) {
      db.prepare(`DELETE FROM ${table} WHERE tournamentId NOT IN (SELECT value FROM json_each(?))
        OR (actor LIKE 'player:%' AND actor NOT IN (SELECT value FROM json_each(?)))`).run(ids, players)
    }
    db.prepare(`DELETE FROM reaction_versions WHERE tournamentId <> ''
      AND tournamentId NOT IN (SELECT value FROM json_each(?))`).run(ids)
    expire.run(Date.now() - 60_000)
    const hasMatches = db.prepare("SELECT 1 FROM reactions WHERE tournamentId = ? AND kind = 'match' LIMIT 1")
    const dropMatches = db.prepare(`DELETE FROM reactions WHERE tournamentId = ? AND kind = 'match'
      AND id NOT IN (SELECT value FROM json_each(?))`)
    for (const t of state.tournaments) {
      if (!hasMatches.get(t.id)) continue
      dropMatches.run(t.id, JSON.stringify(gameRounds(t).flatMap(r => r.matches.map(m => m.id))))
    }
  }

  function change(t: Tournament, body: Record<string, unknown>, actor: string): Result | undefined {
    const { kind, id, emoji } = body || {}
    if ((kind !== 'tournament' && kind !== 'match' && kind !== 'photo' && kind !== 'entry')
      || typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)
      || (emoji !== null && !emojis.includes(emoji as Emoji))) return failure(400, 'Ungültige Reaktion.')
    const exists = kind === 'tournament' ? id === t.id
      : kind === 'match' ? gameRounds(t).some(r => r.matches.some(m => m.id === id))
      : galleryItem.get(t.id, kind, id)
    if (!exists) return failure(404, 'Dieser Inhalt ist nicht mehr verfügbar.')

    const key = [t.id, kind, id, actor] as const
    const old = mine.get(...key)?.emoji ?? null
    if (old === emoji) return
    if (emoji === null) {
      remove.run(...key)
      return
    }
    // Keep retries free and allow removal even at capacity. The shared guest
    // budget limits writes across fresh cookies, tournaments and server restarts.
    const now = Date.now()
    const guest = actor.startsWith('guest:')
    db.exec('SAVEPOINT reaction_write')
    try {
      expire.run(now - 60_000)
      const recent = rate.get(actor) as { total: number, own: number, guests: number }
      if (recent.own >= 60 || recent.total >= 1200 || (guest && recent.guests >= 300)) {
        return failure(429, 'Zu viele Reaktionen. Bitte warte eine Minute.')
      }
      if (old === null) {
        const used = capacity.get(t.id) as { total: number, local: number, guests: number }
        if (used.total >= 100_000 || used.local >= 10_000 || (guest && used.guests >= 5000)) {
          return failure(409, 'Kein Platz für weitere Reaktionen.')
        }
      }
      set.run(...key, emoji as Emoji)
      record.run(t.id, actor, now)
    } catch (error) {
      db.exec('ROLLBACK TO reaction_write')
      throw error
    } finally {
      db.exec('RELEASE reaction_write')
    }
  }

  function handle(path: string, method: string, body: Record<string, unknown>, state: State,
    session: Session, sid: string, previous?: string): Result {
    const route = /^\/api\/reactions(?:\/([\w-]{1,100}))?$/.exec(path)
    if (!route) return failure(404, 'Unbekannte Adresse.')
    const tournamentId = route[1] || ''
    const t = state.tournaments.find(t => t.id === tournamentId)
    // A spectator may poll before their next state refresh after a deletion.
    // Clear that list immediately, but never accept votes for absent content.
    if (tournamentId && !t) {
      if (method === 'GET' || method === 'HEAD') return { status: 200, body: { items: [] } }
      return failure(404, 'Turnier nicht gefunden.')
    }
    const player = !session.pending && (!session.admin || session.canAdmin)
      && state.players.find(p => p.id === session.playerId)
    const actor = player ? 'player:' + player.id : session.admin ? 'admin' : 'guest:' + sid
    if (method === 'POST' && t) {
      if (!player && !session.admin && !sid) return failure(403, 'Bitte lade die Seite neu.')
      const error = change(t, body, actor)
      if (error) return error
    } else if (method !== 'GET' && method !== 'HEAD') return failure(405, 'Diese Aktion ist nicht möglich.')

    const scope = t ? t.id : JSON.stringify(state.tournaments.map(t => t.id))
    const key = [salt, scope, version.get(tournamentId)?.version, actor].join('/')
    const etag = '"' + createHash('sha256').update(key).digest('base64url') + '"'
    if (method !== 'POST' && previous === etag) return { status: 304, body: {}, etag }
    const rows = (t ? detail : overview).all(actor, scope) as Count[]
    return { status: 200, body: { items: aggregate(rows) }, etag }
  }

  return { handle, prune }
}
