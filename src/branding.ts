import type { DatabaseSync } from 'node:sqlite'
import { crc32, inflateSync } from 'node:zlib'
import type { Branding } from './types.ts'

export class BrandingError extends Error {
  status: 400 | 409
  constructor(message: string, status: 400 | 409 = 400) {
    super(message)
    this.status = status
  }
}

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const prefix = 'data:image/png;base64,'
const invalidIcon = 'Das App-Symbol ist ungültig. Bitte wähle das Bild erneut aus.'

function checkIcon(ok: unknown): asserts ok {
  if (!ok) throw new BrandingError(invalidIcon)
}

// Canvas produces non-interlaced, 8-bit RGB or RGBA. Validate the entire bounded
// stream, including row filters. Keep the original pixels and omit metadata.
function decodeIcon(url: unknown, size: 192 | 512) {
  const limit = size === 192 ? 256 * 1024 : 1280 * 1024
  checkIcon(typeof url === 'string' && url.startsWith(prefix) && url.length <= prefix.length + 4 * Math.ceil(limit / 3))
  const raw = url.slice(prefix.length)
  const png = Buffer.from(raw, 'base64')
  checkIcon(png.length <= limit && png.toString('base64') === raw && png.subarray(0, 8).equals(signature))
  const keep = [signature], parts: Buffer[] = []
  let channels = 0, closed = false, done = false
  for (let pos = 8, count = 0; pos + 12 <= png.length; count++) {
    const length = png.readUInt32BE(pos)
    const type = png.toString('latin1', pos + 4, pos + 8)
    const end = pos + 12 + length
    checkIcon(count < 1024 && end <= png.length
      && crc32(png.subarray(pos + 4, end - 4)) === png.readUInt32BE(end - 4))
    const data = png.subarray(pos + 8, end - 4)
    if (count === 0) {
      checkIcon(type === 'IHDR' && length === 13 && data.readUInt32BE() === size && data.readUInt32BE(4) === size
        && data[8] === 8 && (data[9] === 2 || data[9] === 6) && !data[10] && !data[11] && !data[12])
      channels = data[9] === 6 ? 4 : 3
    } else if (type === 'IDAT') {
      checkIcon(!closed)
      parts.push(data)
    } else if (type === 'IEND') {
      checkIcon(length === 0 && end === png.length && parts.length)
      done = true
    } else {
      // Disallow unknown critical chunks, animation and palette/keyed transparency.
      checkIcon(/^[a-z][a-zA-Z][A-Z][a-zA-Z]$/.test(type) && !['acTL', 'fcTL', 'fdAT', 'tRNS'].includes(type))
      if (parts.length) closed = true
      pos = end
      continue
    }
    keep.push(png.subarray(pos, end))
    pos = end
  }
  checkIcon(done)
  const stride = 1 + size * channels
  const packed = Buffer.concat(parts)
  try {
    const { buffer, engine } = inflateSync(packed, { info: true, maxOutputLength: stride * size }) as unknown as {
      buffer: Buffer, engine: { bytesWritten: number }
    }
    checkIcon(engine.bytesWritten === packed.length && buffer.length === stride * size)
    for (let i = 0; i < buffer.length; i += stride) checkIcon(buffer[i] <= 4)
  } catch {
    throw new BrandingError(invalidIcon)
  }
  return Buffer.concat(keep)
}

export function createBranding(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branding (
      id INTEGER PRIMARY KEY CHECK(id = 1), title TEXT NOT NULL, revision INTEGER NOT NULL,
      small BLOB, large BLOB, CHECK((small IS NULL) = (large IS NULL))
    );
    INSERT OR IGNORE INTO branding (id, title, revision) VALUES (1, 'Kickerboard', 0);
  `)
  // Return only public metadata, including on the write path. Both image sizes
  // and the title change in one statement guarded by the caller's revision.
  const fields = `title, revision, CASE WHEN large IS NULL THEN '' ELSE '/kickerboard-512.png?v=' || revision END AS icon`
  const metadata = db.prepare(`SELECT ${fields} FROM branding WHERE id = 1`)
  const image = db.prepare('SELECT CASE ? WHEN 192 THEN small WHEN 512 THEN large END AS bytes FROM branding WHERE id = 1')
  const rename = db.prepare(`UPDATE branding SET title = ?, revision = revision + 1
    WHERE id = 1 AND revision = ? RETURNING ${fields}`)
  const replace = db.prepare(`UPDATE branding SET title = ?, small = ?, large = ?, revision = revision + 1
    WHERE id = 1 AND revision = ? RETURNING ${fields}`)

  function read(): Branding {
    return { ...metadata.get() } as Branding
  }
  function icon(size: 192 | 512): Buffer | undefined {
    const bytes = image.get(size)?.bytes
    if (bytes instanceof Uint8Array) return Buffer.from(bytes)
  }
  function update(body: unknown): Branding {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BrandingError('Ungültige Einstellungen.')
    const { title: input, revision, icons } = body as Record<string, unknown>
    const title = typeof input === 'string' ? input.trim() : ''
    if (typeof input !== 'string' || title.length > 120 || [...title].length > 60 || !/[^\s\p{Cf}]/u.test(title)
      || /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(input)) {
      throw new BrandingError('Bitte gib einen Titel mit 1 bis 60 Zeichen ohne Steuerzeichen ein.')
    }
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
      throw new BrandingError('Ungültiger Stand. Bitte lade die Seite neu.')
    }
    let updated
    if (icons === undefined) {
      updated = rename.get(title, revision)
    } else {
      checkIcon(icons === null || (typeof icons === 'object' && !Array.isArray(icons) && 'small' in icons && 'large' in icons))
      const small = icons && decodeIcon(icons.small, 192)
      const large = icons && decodeIcon(icons.large, 512)
      updated = replace.get(title, small, large, revision)
    }
    if (!updated) throw new BrandingError('Die Einstellungen wurden inzwischen geändert. Bitte lade die Seite neu.', 409)
    return { ...updated } as Branding
  }
  return { read, icon, update }
}
