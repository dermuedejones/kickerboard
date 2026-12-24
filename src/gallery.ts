import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { displayName } from './policy.ts'
import type { Session, State } from './types.ts'

export type GalleryItem = {
  id: string
  author: string
  playerId: string | null
  createdAt: number
  text: string
  canDelete: boolean
  guest: boolean
}

type Result = { status: number, body: object | Uint8Array, type?: string, etag?: string }
type Metadata = Omit<GalleryItem, 'guest' | 'canDelete'> & { kind: 'entry' | 'photo', owner: string }
const failure = (status: number, error: string): Result => ({ status, body: { error } })
const prefix = 'data:image/jpeg;base64,'

// Canvas JPEGs contain a single baseline or progressive frame. Walk the marker
// lengths and scan boundaries so a second frame cannot bypass the size check.
function decodePhoto(url: string) {
  if (!url.startsWith(prefix)) return null
  const raw = url.slice(prefix.length)
  const bytes = Buffer.from(raw, 'base64')
  if (bytes.length < 16 || bytes.toString('base64') !== raw || bytes.readUInt16BE() !== 0xffd8) return null
  const parts = [bytes.subarray(0, 2)]
  let channels = 0, scans = 0, quantization = false, huffman = false
  for (let i = 2; i + 1 < bytes.length && parts.length < 512;) {
    const marker = bytes.readUInt16BE(i)
    if (marker === 0xffd9) {
      if (!scans || i + 2 !== bytes.length) return null
      return Buffer.concat([...parts, bytes.subarray(i)])
    }
    if (i + 4 > bytes.length) return null
    const length = bytes.readUInt16BE(i + 2)
    let end = i + 2 + length
    if (length < 2 || end > bytes.length) return null
    if (marker === 0xffc0 || marker === 0xffc2) {
      if (channels || length < 11 || bytes[i + 4] !== 8) return null
      const height = bytes.readUInt16BE(i + 5), width = bytes.readUInt16BE(i + 7)
      channels = bytes[i + 9]
      if (![1, 3].includes(channels) || length !== 8 + 3 * channels
        || Math.min(width, height) < 1 || Math.max(width, height) > 2400) return null
    } else if (marker === 0xffdb && length >= 67) quantization = true
    else if (marker === 0xffc4 && length >= 20) huffman = true
    else if (marker === 0xffda) {
      const count = bytes[i + 4]
      if (!quantization || !huffman || !channels || count < 1 || count > channels
        || length !== 6 + 2 * count || ++scans > 32) return null
      // FF00 escapes a data byte. FFD0–FFD7 are restart markers inside a scan.
      let next = bytes.indexOf(0xff, end)
      while (next >= 0 && (bytes[next + 1] === 0 || (bytes[next + 1] >= 0xd0 && bytes[next + 1] <= 0xd7))) {
        next = bytes.indexOf(0xff, next + 2)
      }
      if (next <= end) return null
      end = next
    } else if ((marker >= 0xffe0 && marker <= 0xffef) || marker === 0xfffe) {
      // Omit EXIF (including GPS), comments and other application metadata.
      if (marker !== 0xffe0 && marker !== 0xffe2 && marker !== 0xffee) {
        i = end
        continue
      }
    } else if (marker !== 0xffdd || length !== 4) return null
    parts.push(bytes.subarray(i, end))
    i = end
  }
  return null
}

export function createGallery(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS gallery (
      id TEXT PRIMARY KEY, tournamentId TEXT NOT NULL, kind TEXT NOT NULL,
      owner TEXT NOT NULL, author TEXT NOT NULL, playerId TEXT, createdAt INTEGER NOT NULL,
      text TEXT NOT NULL, jpeg BLOB
    );
    CREATE INDEX IF NOT EXISTS gallery_tournament ON gallery(tournamentId, createdAt);
    CREATE TABLE IF NOT EXISTS gallery_posts (
      tournamentId TEXT NOT NULL, owner TEXT NOT NULL, createdAt INTEGER NOT NULL
    );
  `)
  // Keep both image bytes and private ownership keys out of the public listing.
  const list = db.prepare(`SELECT id, kind, owner, author, playerId, createdAt, text FROM gallery
    WHERE tournamentId = ? ORDER BY createdAt DESC, rowid DESC`)
  const image = db.prepare('SELECT jpeg FROM gallery WHERE tournamentId = ? AND id = ? AND jpeg IS NOT NULL')
  const find = db.prepare('SELECT owner FROM gallery WHERE tournamentId = ? AND id = ?')
  const remove = db.prepare('DELETE FROM gallery WHERE tournamentId = ? AND id = ?')
  const add = db.prepare('INSERT INTO gallery VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const cleanup = db.prepare('DELETE FROM gallery_posts WHERE createdAt <= ?')
  const record = db.prepare('INSERT INTO gallery_posts VALUES (?, ?, ?)')
  const rates = db.prepare(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE owner = ?) AS own,
    COUNT(*) FILTER (WHERE owner LIKE 'guest:%') AS guests FROM gallery_posts`)
  const storage = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(length(jpeg)), 0) AS bytes,
    COUNT(*) FILTER (WHERE tournamentId = ? AND kind = ?) AS local FROM gallery`)

  // The list includes per-viewer permissions. Its ETag depends on the viewer,
  // the active moderation mode and the gallery contents on this server.
  let revision = randomUUID()
  function prune(state: State) {
    const ids = JSON.stringify(state.tournaments.map(t => t.id))
    for (const table of ['gallery', 'gallery_posts']) {
      const {changes} = db.prepare(`DELETE FROM ${table} WHERE tournamentId NOT IN (SELECT value FROM json_each(?))`).run(ids)
      if (changes) revision = randomUUID()
    }
  }

  function handle(path: string, method: string, body: Record<string, unknown>, state: State,
    session: Session, sid: string, previous?: string): Result {
    const route = /^\/api\/gallery\/([\w-]{1,100})(?:\/([\w-]{1,100}))?$/.exec(path)
    if (!route || !state.tournaments.some(t => t.id === route[1])) return failure(404, 'Turnier nicht gefunden.')
    const [, tournamentId, itemId] = route
    const player = !session.pending && (!session.admin || session.canAdmin)
      && state.players.find(p => p.id === session.playerId)
    const guest = !session.admin && !player
    const owner = player ? 'player:' + player.id : session.admin ? 'admin' : 'guest:' + sid
    const canDelete = (key: string) => session.admin || (!!(player || sid) && owner === key)

    if (method === 'GET' || method === 'HEAD') {
      if (itemId) {
        const row = image.get(tournamentId, itemId)
        if (!row) return failure(404, 'Bild nicht gefunden.')
        return { status: 200, body: row.jpeg as Uint8Array, type: 'image/jpeg' }
      }
      const cacheKey = [revision, tournamentId, session.admin, owner].join('/')
      const etag = '"' + createHash('sha256').update(cacheKey).digest('base64url') + '"'
      if (etag === previous) return { status: 304, body: {}, etag }
      const photos: GalleryItem[] = [], entries: GalleryItem[] = []
      for (const { owner: key, kind, ...item } of list.all(tournamentId) as Metadata[]) {
        const items = kind === 'entry' ? entries : photos
        items.push({ ...item, canDelete: canDelete(key), guest: key.startsWith('guest:') })
      }
      return { status: 200, body: { photos, entries }, etag }
    }
    if (method === 'DELETE' && itemId) {
      const item = find.get(tournamentId, itemId)
      if (!item) return failure(404, 'Beitrag nicht gefunden.')
      if (!canDelete(item.owner as string)) return failure(403, 'Du kannst nur eigene Beiträge löschen.')
      remove.run(tournamentId, itemId)
      revision = randomUUID()
      return { status: 200, body: { ok: true } }
    }
    if (method !== 'POST' || itemId) return failure(405, 'Diese Aktion ist nicht möglich.')
    if (!body || (body.kind !== 'photo' && body.kind !== 'entry')) return failure(400, 'Ungültiger Beitrag.')
    const { kind, text: input = '', name = '' } = body
    if (guest && kind === 'photo') return failure(403, 'Für Fotos brauchst du ein bestätigtes Spielerprofil.')
    if (guest && !sid) return failure(403, 'Bitte lade die Seite neu.')
    if (guest && (typeof name !== 'string' || name.length > 48 || /[\x00-\x1f]/.test(name))) {
      return failure(400, 'Bitte gib einen Namen mit höchstens 48 Zeichen ein.')
    }
    if (typeof input !== 'string' || input.includes('\0')) return failure(400, 'Ungültiger Text.')
    const text = input.trim()
    if (kind === 'entry' && (!text || input.length > 600 || body.image !== undefined)) {
      return failure(400, 'Bitte gib einen Text mit 1 bis 600 Zeichen ohne Bild ein.')
    }
    let jpeg: Buffer | null = null
    if (kind === 'photo') {
      if (input.length > 160) return failure(400, 'Die Bildunterschrift darf höchstens 160 Zeichen haben.')
      if (typeof body.image !== 'string') return failure(400, 'Bitte wähle ein JPEG-Bild aus.')
      if (body.image.length > 1_500_000) return failure(413, 'Das Foto ist zu groß.')
      jpeg = decodePhoto(body.image)
      if (!jpeg) return failure(400, 'Bitte wähle ein gültiges JPEG mit maximal 2400 × 2400 Pixeln aus.')
    }
    const author = player ? displayName(player) : session.admin ? 'Turnierleitung' : (name as string).trim() || 'Gast'
    const now = Date.now()
    // Keep a rolling minute of writes, including deleted posts, across restarts
    // and tournaments. A fresh guest cookie cannot bypass the shared guest cap.
    db.exec('SAVEPOINT gallery_post')
    try {
      cleanup.run(now - 60_000)
      const rate = rates.get(owner) as { own: number, total: number, guests: number }
      if (rate.total >= 120 || rate.own >= (guest ? 5 : 20) || (guest && rate.guests >= 30)) {
        return failure(429, 'Zu viele Beiträge. Bitte warte eine Minute.')
      }
      const used = storage.get(tournamentId, kind) as { total: number, local: number, bytes: number }
      if (used.total >= 20_000 || used.local >= (kind === 'photo' ? 300 : 1000)
        || used.bytes + (jpeg?.length ?? 0) > 512 * 1024 * 1024) {
        return failure(409, 'Kein Platz für weitere Beiträge. Bitte wende dich an die Turnierleitung.')
      }
      const id = randomUUID()
      add.run(id, tournamentId, kind, owner, author, player ? player.id : null, now, text, jpeg)
      record.run(tournamentId, owner, now)
      revision = randomUUID()
      return { status: 200, body: { ok: true, id } }
    } catch (error) {
      db.exec('ROLLBACK TO gallery_post')
      throw error
    } finally {
      db.exec('RELEASE gallery_post')
    }
  }

  return { handle, prune }
}
