import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'
import { extractRelease } from '../src/releaseArchive.ts'

const version = '2.1.0'
const manifest = { name: 'kickerboard', version }
const tree: Record<string, string> = {
  '': '', 'release.json': JSON.stringify({ ...manifest, format: 1 }), 'package.json': JSON.stringify(manifest),
  'server.ts': 'server', 'Start.sh': '#!/bin/sh\n', 'Start.ps1': 'ps1', 'Start.cmd': 'cmd', LICENSE: 'license',
  'src/': '', 'src/supervisor.ts': 'supervisor',
  'dist/': '', 'dist/index.html': '<script src="/assets/app.js"></script><link href="/assets/app.css">',
  'dist/mark.svg': '<svg/>', 'dist/sw.js': 'worker', 'dist/assets/': '',
  'dist/assets/app.js': 'console.log("Grüße")', 'dist/assets/app.css': 'body{}',
  'node_modules/': '', 'node_modules/web-push/': '', 'node_modules/web-push/package.json': '{}',
  'node_modules/web-push/src/': '', 'node_modules/web-push/src/index.js': 'push',
  'node_modules/node-forge/': '', 'node_modules/node-forge/package.json': '{}',
  'node_modules/node-forge/lib/': '', 'node_modules/node-forge/lib/index.js': 'forge',
}

// Generate small zip -X fixtures without relying on zip being installed on the test host.
function archive(changes: Record<string, string | null> = {}) {
  const entries: Buffer[] = [], headers: Buffer[] = []
  let offset = 0
  for (const [path, content] of Object.entries({ ...tree, ...changes })) {
    if (content === null) continue
    const name = Buffer.from('Kickerboard/' + path)
    const dir = !path || path.endsWith('/')
    const deflate = !dir && path !== 'Start.cmd'
    const data = Buffer.from(content)
    const packed = deflate ? deflateRawSync(data) : data
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(deflate ? 20 : 10, 4)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(0x031e, 4)
    local.copy(central, 6, 4)
    central.writeUInt32LE(dir ? 0x41ed0010 : 0x81a40000, 38)
    central.writeUInt32LE(offset, 42)
    entries.push(local, name, packed)
    headers.push(central, name)
    offset += local.length + name.length + packed.length
  }
  const directory = Buffer.concat(headers)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(headers.length / 2, 8)
  end.writeUInt16LE(headers.length / 2, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...entries, directory, end])
}

function stage(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'kickerboard-archive-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('extracts stored and deflated files into the empty stage, stripping exactly one root', t => {
  const dir = stage(t)
  const bytes = archive()
  extractRelease(bytes, dir, version)
  for (const [path, content] of Object.entries(tree)) {
    if (!path || path.endsWith('/')) assert.ok(statSync(join(dir, path)).isDirectory())
    else assert.equal(readFileSync(join(dir, path), 'utf8'), content)
  }
  if (process.platform !== 'win32') assert.ok(statSync(join(dir, 'Start.sh')).mode & 0o100)
  writeFileSync(join(dir, 'server.ts'), 'preserve me')
  assert.throws(() => extractRelease(bytes, dir, version), /entpackt/)
  assert.equal(readFileSync(join(dir, 'server.ts'), 'utf8'), 'preserve me')
})

test('refuses staging through a link', { skip: process.platform === 'win32' }, t => {
  const dir = stage(t), link = join(stage(t), 'link')
  symlinkSync(dir, link)
  assert.throws(() => extractRelease(archive(), link, version), /entpackt/)
  assert.deepEqual(readdirSync(dir), [])
})

test('rejects private data, traversal, ambiguous names and Windows collisions before writing', t => {
  const dir = stage(t)
  for (const path of [
    'data/', 'src/DATA/', 'src/.env', 'src/kicker.sqlite-wal', 'src/admin.key', 'dist/backup.PEM',
    'other/', 'secret.json', 'server.ts/child', '../other', '/outside', 'src/../other',
    'src//x', 'src/./x', 'src/x\\y', 'src/C:/x', 'src/name:stream', 'dist/COM1.js', 'src/Lpt9',
    'src/aux.txt', 'src/short~1', 'src/test.', 'src/test ', 'src/test\0', 'src/ü', 'src/superVisor.ts',
    'src/SUPERVISOR.TS/', 'SRC/', 'dist/ASSETS/app.bin',
  ]) {
    assert.throws(() => extractRelease(archive({ [path]: '' }), dir, version), /Pfade/, path)
  }
  assert.deepEqual(readdirSync(dir), [])
})

test('checks both manifests, the expected version, launchers, browser assets and dependencies', t => {
  const dir = stage(t)
  for (const path of ['release.json','package.json','server.ts','Start.cmd','src/supervisor.ts','dist/index.html',
    'dist/assets/app.js','dist/assets/app.css','node_modules/web-push/src/index.js']) {
    assert.throws(() => extractRelease(archive({ [path]: null }), dir, version), /unvollständig/, path)
  }
  for (const [path, data] of [
    ['release.json', { ...manifest, format: 2 }],
    ['release.json', { ...manifest, format: 1, version: '2.0.0' }],
    ['package.json', { ...manifest, name: 'other' }],
    ['package.json', { ...manifest, version: '2.0.0' }],
  ] as const) assert.throws(() => extractRelease(archive({ [path]: JSON.stringify(data) }), dir, version), /Version/)
  assert.throws(() => extractRelease(archive(), dir, '2.2.0'), /Version/)
  assert.throws(() => extractRelease(archive({ 'package.json': '{' }), dir, version), /beschädigt/)
  assert.deepEqual(readdirSync(dir), [])
})

test('rejects links, damaged ZIP headers and content, unsupported features and expansion beyond limits', t => {
  const dir = stage(t)
  const bytes = archive()
  const local = bytes.indexOf('Kickerboard/server.ts') - 30
  const central = bytes.lastIndexOf('Kickerboard/server.ts') - 46
  function reject(change: (buf: Buffer) => void, message = /beschädigt/) {
    const copy = Buffer.from(bytes)
    change(copy)
    assert.throws(() => extractRelease(copy, dir, version), message)
  }
  reject(buf => buf.writeUInt32LE(0xa1ff0000, central + 38), /Pfade/)
  reject(buf => buf.writeUInt32LE(0x81a40400, central + 38), /Pfade/)
  reject(buf => buf[local + 30]++)
  reject(buf => buf.writeUInt32LE(0, central + 42))
  reject(buf => buf.writeUInt16LE(1, central + 8))
  reject(buf => buf.writeUInt16LE(1, central + 30))
  reject(buf => buf.writeUInt32LE(0, buf.length - 6))
  reject(buf => buf[buf.indexOf('Kickerboard/Start.cmd') + 'Kickerboard/Start.cmd'.length]++)
  reject(buf => buf.writeUInt16LE(4097, buf.length - 12), /große Dateien/)
  reject(buf => buf.writeUInt32LE(33 * 1024 * 1024, central + 24), /große Dateien/)
  // Both headers understate the output length. Inflation must stop at that cap.
  reject(buf => { buf.writeUInt32LE(1, local + 22); buf.writeUInt32LE(1, central + 24) })
  for (const broken of [Buffer.alloc(0), bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.of(1)])]) {
    assert.throws(() => extractRelease(broken, dir, version), /beschädigt/)
  }
  assert.deepEqual(readdirSync(dir), [])
})
