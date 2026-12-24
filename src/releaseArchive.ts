import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'

const MiB = 1024 * 1024
const prefix = 'Kickerboard/'
const directories = new Set(['dist', 'src', 'scripts', 'test', 'public', 'node_modules'])
const rootFiles = new Set([
  'server.ts', 'Start.cmd', 'Start.ps1', 'Start.sh', 'package.json', 'release.json',
  'package-lock.json', 'README.md', 'LICENSE', 'index.html', 'tsconfig.json',
])
const required = [
  'server.ts', 'Start.cmd', 'Start.ps1', 'Start.sh', 'LICENSE', 'src/supervisor.ts',
  'dist/index.html', 'dist/sw.js', 'dist/mark.svg',
  'node_modules/web-push/package.json', 'node_modules/web-push/src/index.js',
  'node_modules/node-forge/package.json', 'node_modules/node-forge/lib/index.js',
]
const invalid = 'Die ZIP-Datei ist beschädigt oder hat ein unbekanntes Format.'
const unsafe = 'Das Update enthält unzulässige Pfade oder Verknüpfungen.'
const incomplete = 'Das Update ist unvollständig. Bitte lade es erneut herunter.'
const tooLarge = 'Das Update enthält zu viele oder zu große Dateien.'
const wrongVersion = 'Das Paket passt nicht zur angeforderten Kickerboard-Version.'

type Files = Map<string, Buffer | null> // null is an explicit directory

function check(ok: unknown, message = invalid): asserts ok {
  if (!ok) throw new Error(message)
}

function checkPath(path: string, dir: boolean, files: Files) {
  const parts = path.split('/')
  check(parts.length <= 16 && path.length <= 220, unsafe)
  for (const part of parts) {
    // ASCII only. Excludes hidden paths, drive names, streams, separators and DOS aliases.
    check(/^[A-Za-z0-9_@+-][A-Za-z0-9_@+.-]{0,119}$/.test(part) && !part.endsWith('.')
      && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
      && !/^(?:data|scratch|backups|secrets)$/i.test(part)
      && !/\.(?:env|sqlite3?(?:-.*)?|db(?:-.*)?|key|pem|pfx|p12|crt|cer)$/i.test(part), unsafe)
  }
  if (parts.length === 1) check((dir ? directories : rootFiles).has(path), unsafe)
  else check(files.get(path.slice(0, path.lastIndexOf('/'))) === null, unsafe)
}

function inflate(packed: Buffer, size: number) {
  try {
    // With info:true Node also reports how many bytes the raw deflate stream consumed.
    const result = inflateRawSync(packed, { info: true, maxOutputLength: Math.max(1, size) }) as unknown as {
      buffer: Buffer, engine: { bytesWritten: number }
    }
    check(result.engine.bytesWritten === packed.length)
    return result.buffer
  } catch {
    throw new Error(invalid)
  }
}

// The Linux release job writes a single, ordered zip -X tree. Reject ZIP64,
// extra fields, descriptors, comments, other compression methods and unlisted data.
function unpack(zip: Buffer): Files {
  check(zip.length <= 64 * MiB, tooLarge)
  const end = zip.length - 22
  check(end >= 0 && zip.readUInt32LE(end) === 0x06054b50 && zip.readUInt32LE(end + 4) === 0
    && zip.readUInt16LE(end + 20) === 0)
  const count = zip.readUInt16LE(end + 10)
  const central = zip.readUInt32LE(end + 16)
  check(count <= 4096, tooLarge)
  check(count > 0 && zip.readUInt16LE(end + 8) === count && central + zip.readUInt32LE(end + 12) === end)
  const files: Files = new Map()
  const seen = new Set<string>()
  let pos = central, local = 0, expanded = 0
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && zip.readUInt32LE(pos) === 0x02014b50)
    const method = zip.readUInt16LE(pos + 10)
    const checksum = zip.readUInt32LE(pos + 16)
    const compressed = zip.readUInt32LE(pos + 20)
    const size = zip.readUInt32LE(pos + 24)
    const length = zip.readUInt16LE(pos + 28)
    const attrs = zip.readUInt32LE(pos + 38)
    expanded += size
    check(size <= 32 * MiB && expanded <= 128 * MiB, tooLarge)
    check(zip[pos + 5] === 3 && zip.readUInt16LE(pos + 8) === 0 && (method === 0 || method === 8)
      && zip.readUInt16LE(pos + 6) === (method === 8 ? 20 : 10)
      && zip.readUInt32LE(pos + 30) === 0 && zip.readUInt16LE(pos + 34) === 0
      && zip.readUInt32LE(pos + 42) === local && pos + 46 + length <= end)

    // Match every local field from version through extra length, including both sizes and CRC.
    const name = zip.subarray(pos + 46, pos + 46 + length)
    const start = local + 30 + length
    check(start + compressed <= central && zip.readUInt32LE(local) === 0x04034b50
      && zip.subarray(local + 4, local + 30).equals(zip.subarray(pos + 6, pos + 32))
      && zip.subarray(local + 30, start).equals(name))
    const full = name.toString('latin1')
    const dir = full.endsWith('/')
    check((attrs >>> 28) === (dir ? 4 : 8) && (attrs & 0xffff) === (dir ? 16 : 0), unsafe)
    check(full.startsWith(prefix) && (i === 0) === (full === prefix), unsafe)
    const path = full.slice(prefix.length, dir ? -1 : undefined)
    if (i !== 0) checkPath(path, dir, files)
    check(!seen.has(path.toLowerCase()), unsafe)
    seen.add(path.toLowerCase())

    check(!dir || (method === 0 && size === 0))
    const packed = zip.subarray(start, start + compressed)
    const data = method === 8 ? inflate(packed, size) : packed
    check(data.length === size && crc32(data) === checksum)
    files.set(path, dir ? null : data)
    local = start + compressed
    pos += 46 + length
  }
  check(pos === end && local === central)
  return files
}

function verify(files: Files, version: string) {
  check(/^(?:0|[1-9]\d{0,14})(?:\.(?:0|[1-9]\d{0,14})){2}$/.test(version), wrongVersion)
  for (const path of ['package.json', 'release.json']) {
    const data = files.get(path)
    check(data?.length && data.length <= 64 * 1024, incomplete)
    let manifest
    try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) }
    catch { throw new Error(invalid) }
    check(manifest?.name === 'kickerboard' && manifest.version === version, wrongVersion)
    if (path === 'release.json') check(manifest.format === 1, wrongVersion)
  }
  for (const path of required) check(files.get(path)?.length, incomplete)
  const html = files.get('dist/index.html')!.toString('utf8')
  const js = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  const css = html.match(/href="(\/assets\/[^"]+\.css)"/)?.[1]
  check(js && css && files.get('dist' + js)?.length && files.get('dist' + css)?.length, incomplete)
}

// Only write to a fresh, private staging directory once every entry has passed validation.
export function extractRelease(bytes: Buffer, destination: string, expectedVersion: string): void {
  const files = unpack(bytes)
  verify(files, expectedVersion)
  const root = resolve(destination)
  try {
    check(lstatSync(root).isDirectory() && readdirSync(root).length === 0)
    for (const [path, data] of files) {
      if (!path) continue
      const target = join(root, path)
      if (data === null) mkdirSync(target, { mode: 0o700 })
      else writeFileSync(target, data, { flag: 'wx', mode: path === 'Start.sh' ? 0o700 : 0o600 })
    }
  } catch {
    throw new Error('Das Update konnte nicht entpackt werden. Prüfe Speicherplatz und Schreibrechte.')
  }
}
