import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { BrandingError, createBranding } from '../src/branding.ts'

const small = readFileSync(new URL('../public/kickerboard-192.png', import.meta.url))
const large = readFileSync(new URL('../public/kickerboard-512.png', import.meta.url))
const url = (png: Buffer) => 'data:image/png;base64,' + png.toString('base64')
const icons = { small: url(small), large: url(large) }
const initial = { title: 'Kickerboard', icon: '', revision: 0 }

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  return { ...createBranding(db), reopen: () => createBranding(db) }
}

function error(status: 400 | 409) {
  return (e: unknown) => e instanceof BrandingError && e.status === status && !!e.message
}

test('stores real icons separately, keeps them across title changes and resets both explicitly', t => {
  const branding = setup(t)
  assert.deepEqual(branding.read(), initial)
  assert.equal(branding.icon(192), undefined)
  assert.equal(branding.icon(512), undefined)
  const title = 'Tisch & Tor <Berlin> ⚽'
  const created = branding.update({ title: '  ' + title + '  ', revision: 0, icons })
  assert.deepEqual(created, { title, revision: 1, icon: '/kickerboard-512.png?v=1' })
  const restarted = branding.reopen()
  assert.deepEqual(restarted.read(), created)
  assert.deepEqual(restarted.icon(192), small)
  assert.deepEqual(restarted.icon(512), large)
  const renamed = restarted.update({ title: 'Neuer Name', revision: 1 })
  assert.deepEqual(renamed, { title: 'Neuer Name', revision: 2, icon: '/kickerboard-512.png?v=2' })
  assert.deepEqual(restarted.icon(192), small)
  assert.deepEqual(restarted.icon(512), large)
  assert.deepEqual(restarted.update({ title: 'Kickerboard', revision: 2, icons: null }), { ...initial, revision: 3 })
  assert.equal(branding.icon(192), undefined)
  assert.equal(branding.icon(512), undefined)
})

test('a stale editor cannot rename, remove or overwrite another saved version', t => {
  const first = setup(t), second = first.reopen()
  const { revision } = second.read()
  const saved = first.update({ title: 'Aktuell', revision, icons })
  for (const change of [{}, { icons: null }, { icons }]) {
    assert.throws(() => second.update({ title: 'Veraltet', revision, ...change }), error(409))
  }
  assert.deepEqual(second.read(), saved)
  assert.deepEqual(second.icon(512), large)
})

test('rejects invalid titles and revisions while retaining ordinary Unicode and emoji', t => {
  const { read, update } = setup(t)
  for (const body of [null, [], 42, {}, { title: 'Test' }, { revision: 0 }]) {
    assert.throws(() => update(body), error(400))
  }
  for (const title of [false, 0, {}, null, '  ', '\u200b', 'A\0B', 'A\nB', 'A\u009f', 'A\u202eB', '\ud800', 'T'.repeat(61)]) {
    assert.throws(() => update({ revision: 0, title }), error(400))
  }
  for (const revision of [-1, 0.1, null, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => update({ title: 'Test', revision }), error(400))
  }
  assert.deepEqual(read(), initial)
  const title = '🏆'.repeat(60)
  assert.deepEqual(update({ title, revision: 0 }), { title, icon: '', revision: 1 })
})

function chunk(type: string, data: Buffer) {
  const out = Buffer.alloc(data.length + 12)
  out.writeUInt32BE(data.length)
  out.write(type, 4)
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4)
  return out
}

const header = small.subarray(0, 33)
const end = small.subarray(-12)
const rgba = Buffer.alloc(192 * (1 + 192 * 4))
rgba.set([0, 10, 52, 200, 125])
const pixels = chunk('IDAT', deflateSync(rgba))

test('retains the alpha channel and removes ancillary image metadata', t => {
  const { icon, update } = setup(t)
  const metadata = chunk('tEXt', Buffer.from('Author\0Private Name'))
  const image = Buffer.concat([header, metadata, pixels, end])
  update({ title: 'Sport', revision: 0, icons: { ...icons, small: url(image) } })
  assert.deepEqual(icon(192), Buffer.concat([header, pixels, end]))
})

test('checks both icon sizes and data URLs atomically, before replacing the old pair', t => {
  const b = setup(t)
  const saved = b.update({ title: 'Original', revision: 0, icons })
  for (const invalid of [
    {}, [], true, { small: icons.small }, { large: icons.large }, { ...icons, small: 123 },
    { ...icons, large: icons.small }, { ...icons, small: icons.large },
    { ...icons, large: icons.large.replace('image/png', 'image/jpeg') },
    { ...icons, small: icons.small + '\n' }, { ...icons, large: url(Buffer.alloc(1400000)) },
    { small: url(Buffer.concat([header, pixels, end])), large: 'broken' },
  ]) {
    assert.throws(() => b.update({ title: 'Änderung', revision: 1, icons: invalid }), error(400))
  }
  assert.deepEqual(b.read(), saved)
  assert.deepEqual(b.icon(192), small)
  assert.deepEqual(b.icon(512), large)
})

test('rejects malformed, truncated or oversized PNG streams with otherwise valid headers', t => {
  const { read, update } = setup(t)
  const badCrc = Buffer.from(small)
  badCrc[50] ^= 1
  const wrongFilter = Buffer.from(rgba)
  wrongFilter[192 * 4 + 1] = 5
  const stream = (data: Buffer) => Buffer.concat([header, chunk('IDAT', data), end])
  for (const png of [
    Buffer.alloc(60), badCrc, small.subarray(0, -1), Buffer.concat([small, Buffer.of(0)]),
    Buffer.concat([header, end]), Buffer.concat([header, header.subarray(8), pixels, end]),
    Buffer.concat([header, chunk('acTL', Buffer.alloc(8)), pixels, end]),
    Buffer.concat([header, pixels, chunk('tEXt', Buffer.alloc(2)), pixels, end]),
    stream(Buffer.of(1, 2)), stream(deflateSync(wrongFilter)), stream(deflateSync(rgba.subarray(0, -1))),
    stream(deflateSync(Buffer.alloc(4 * 1024 * 1024))), stream(Buffer.concat([deflateSync(rgba), Buffer.of(0)])),
  ]) {
    assert.throws(() => update({ title: 'Test', revision: 0, icons: { ...icons, small: url(png) } }), error(400))
  }
  assert.deepEqual(read(), initial)
})
