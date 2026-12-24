import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { createGallery, type GalleryItem } from '../src/gallery.ts'
import { seed } from '../src/seed.ts'
import type { Session } from '../src/types.ts'

const jpeg = readFileSync(new URL('../public/images/lena.jpg', import.meta.url))
const dataUrl = (bytes: Buffer) => 'data:image/jpeg;base64,' + bytes.toString('base64')
const photo = { kind: 'photo', image: dataUrl(jpeg) }
const entry = { kind: 'entry', text: 'Gut gespielt!' }
const path = '/api/gallery/demo-cup'
const other = '/api/gallery/second'
const guest: Session = { admin: false, playerId: null, pending: null, requests: [] }
const admin = { ...guest, admin: true }
const player = { ...guest, playerId: 'fan' }
const pending = { ...guest, pending: 'fan' }

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const state = seed()
  state.players.push({ id: 'fan', name: 'Loginname', nickname: '  Kiki  ', image: '' })
  state.tournaments.push({ ...state.tournaments[0], id: 'second', name: 'Zweiter Cup', rounds: [] })
  let gallery = createGallery(db)
  function client(session = guest, sid = 'private-session-id', base = path) {
    const request = (method: string, suffix = '', body: Record<string, unknown> = {}) =>
      gallery.handle(base + suffix, method, body, state, session, sid)
    return {
      request,
      poll: (previous?: string) => gallery.handle(base, 'GET', {}, state, session, sid, previous),
      get: (id: string) => request('GET', '/' + id),
      post: (body: Record<string, unknown>) => request('POST', '', body),
      remove: (id: string) => request('DELETE', '/' + id),
      list() {
        const result = request('GET')
        assert.equal(result.status, 200)
        return result.body as { photos: GalleryItem[], entries: GalleryItem[] }
      }
    }
  }
  return { client, state, prune: () => gallery.prune(state), restart: () => { gallery = createGallery(db) } }
}

test('polling only reuses an unchanged list with the same permissions', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const album = createGallery(db)
  const state = seed()
  const list = (tag?:string, sid='first') => album.handle(path,'GET',{},state,guest,sid,tag)
  const before = list().etag
  assert.ok(before)
  assert.equal(list(before).status,304)
  const item = album.handle(path,'POST',entry,state,guest,'first').body as {id:string}
  const after = list(before)
  assert.equal(after.status,200)
  assert.equal(list(after.etag).status,304)
  assert.equal(list(after.etag,'second').status,200)
  assert.equal(album.handle(path+'/'+item.id,'DELETE',{},state,guest,'first').status,200)
  assert.equal(list(after.etag).status,200)
})

test('public metadata excludes private keys, image bytes and profile logins, with newest items first', t => {
  const { client, state, restart } = setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const before = structuredClone(state)
  assert.equal(client(player).post({ ...photo, name: 'Fake', text: '  Foto  ' }).status, 200)
  assert.equal(client(admin).post({ ...photo, name: 'Fake' }).status, 200)
  assert.equal(client(player).post({ ...entry, name: 'Fake' }).status, 200)
  restart()
  const { photos, entries } = client().list()
  assert.deepEqual(photos, [
    { id: photos[0].id, createdAt: 1_000_000, text: '', author: 'Turnierleitung', playerId: null, guest: false, canDelete: false },
    { id: photos[1].id, createdAt: 1_000_000, text: 'Foto', author: 'Kiki', playerId: 'fan', guest: false, canDelete: false }
  ])
  assert.deepEqual(entries, [
    { id: entries[0].id, createdAt: 1_000_000, text: entry.text, author: 'Kiki', playerId: 'fan', guest: false, canDelete: false }
  ])
  const result = client().get(photos[1].id)
  assert.equal(result.type, 'image/jpeg')
  assert.deepEqual(Buffer.from(result.body as Uint8Array), jpeg)
  assert.equal(client().get(entries[0].id).status, 404)
  assert.deepEqual(state, before)
})

test('guest and pending entries stay labeled, with deletion tied to their own session', t => {
  const { client } = setup(t)
  const first = client(), second = client(pending, 'other-private-sid')
  assert.equal(first.post(photo).status, 403)
  assert.equal(second.post(photo).status, 403)
  assert.equal(client({ ...guest, playerId: 'unknown' }).post(photo).status, 403)
  assert.equal(client(guest, '').post(entry).status, 403)
  assert.equal(first.post({ ...entry, playerId: 'fan', guest: false }).status, 200)
  assert.equal(second.post({ ...entry, name: '   Turnierleitung ' }).status, 200)
  const { entries } = first.list()
  assert.deepEqual(entries.map(row => [row.author, row.playerId, row.guest, row.canDelete]), [
    ['Turnierleitung', null, true, false], ['Gast', null, true, true]
  ])
  assert.doesNotMatch(JSON.stringify(entries), /private|sid|owner/i)
  assert.equal(first.remove(entries[0].id).status, 403)
  assert.equal(second.remove(entries[1].id).status, 403)
  assert.equal(first.remove(entries[1].id).status, 200)
  assert.equal(client(admin).remove(entries[0].id).status, 200)
  assert.deepEqual(first.list().entries, [])
})

test('a confirmed profile can remove its posts on another device, admins can moderate all posts', t => {
  const { client } = setup(t)
  assert.equal(client(player).post(photo).status, 200)
  assert.equal(client(admin).post(entry).status, 200)
  const next = client(player, 'new-session')
  const { photos, entries } = next.list()
  assert.equal(photos[0].canDelete, true)
  assert.equal(entries[0].canDelete, false)
  assert.equal(next.remove(entries[0].id).status, 403)
  assert.equal(client(admin).list().photos[0].canDelete, true)
  assert.equal(client(pending).remove(photos[0].id).status, 403)
  assert.equal(client({ ...guest, playerId: 'demo-lena' }).remove(photos[0].id).status, 403)
  assert.equal(next.remove(photos[0].id).status, 200)
  assert.equal(next.remove(photos[0].id).status, 404)
  assert.equal(next.get(photos[0].id).status, 404)
})

test('switching moderation refreshes gallery permissions without changing the player’s authorship', t => {
  const { client } = setup(t)
  const profile = client({ ...player, canAdmin: true })
  const moderator = client({ ...player, canAdmin: true, admin: true })
  assert.equal(client(admin).post(entry).status, 200)
  assert.equal(moderator.post(photo).status, 200)
  assert.equal(moderator.post(entry).status, 200)
  const { photos, entries } = profile.list()
  for (const own of [photos[0], entries[0]]) {
    assert.equal(own.author, 'Kiki')
    assert.equal(own.playerId, player.playerId)
    assert.equal(own.canDelete, true)
  }
  const other = entries[1]
  assert.equal(other.canDelete, false)
  const normalTag = profile.poll().etag
  assert.equal(profile.poll(normalTag).status, 304)
  const elevated = moderator.poll(normalTag)
  assert.equal(elevated.status, 200)
  assert.equal(moderator.list().entries[1].canDelete, true)
  assert.equal(moderator.poll(elevated.etag).status, 304)
  assert.equal(profile.poll(elevated.etag).status, 200)
  assert.equal(profile.remove(other.id).status, 403)
  assert.equal(moderator.remove(other.id).status, 200)
  assert.equal(profile.remove(photos[0].id).status, 200)
})

test('photo and post paths are tournament-scoped and pruning clears only removed tournaments', t => {
  const { state, client, prune } = setup(t)
  const first = client(admin), second = client(admin, 'second', other)
  first.post(photo)
  first.post(entry)
  second.post(entry)
  const id = first.list().photos[0].id
  assert.equal(second.get(id).status, 404)
  assert.equal(second.remove(id).status, 404)
  assert.equal(first.request('GET', '/one/two').status, 404)
  assert.equal(first.request('DELETE').status, 405)
  assert.equal(first.request('POST', '/' + id, entry).status, 405)
  const tournament = state.tournaments.shift()!
  assert.equal(first.get(id).status, 404)
  assert.equal(first.post(entry).status, 404)
  prune()
  state.tournaments.push(tournament)
  assert.deepEqual(first.list(), { entries: [], photos: [] })
  assert.equal(first.get(id).status, 404)
  assert.equal(second.list().entries.length, 1)
})

test('invalid input cannot introduce blank entries, oversized captions or hidden images', t => {
  const { client } = setup(t)
  for (const body of [
    {}, { kind: 'invalid' }, { ...entry, name: 'a'.repeat(49) }, { ...entry, name: 7 },
    { ...entry, text: ' \n ' }, { ...entry, text: 'a'.repeat(601) }, { ...entry, text: 7 },
    { ...entry, image: photo.image }, { ...entry, text: 'a\0b' }
  ]) assert.equal(client().post(body).status, 400)
  assert.equal(client(admin).post({ ...photo, text: 'a'.repeat(161) }).status, 400)
  assert.equal(client().post({ ...entry, text: 'a'.repeat(600), name: 'a'.repeat(48) }).status, 200)
  assert.equal(client(admin).post({ ...photo, text: 'a'.repeat(160) }).status, 200)
})

test('JPEG uploads enforce canonical base64, marker structure, byte and dimension bounds, and drop EXIF', t => {
  const { client } = setup(t)
  const sender = client(player)
  const oversized = Buffer.from(jpeg)
  oversized.writeUInt16BE(2401, oversized.indexOf(Buffer.from([0xff, 0xc0])) + 7)
  const invalidSegment = Buffer.from(jpeg)
  invalidSegment.writeUInt16BE(0xffff, 4)
  for (const image of [
    undefined, 'data:image/png;base64,abc', photo.image + ' ', dataUrl(Buffer.from('no jpeg')),
    dataUrl(jpeg.subarray(0, -2)), dataUrl(invalidSegment), dataUrl(oversized),
    dataUrl(Buffer.concat([jpeg, jpeg]))
  ]) assert.equal(sender.post({ ...photo, image }).status, 400)
  assert.equal(sender.post({ ...photo, image: 'a'.repeat(1_500_001) }).status, 413)
  assert.deepEqual(sender.list().photos, [])
  const exif = Buffer.from([0xff, 0xe1, 0, 8, 69, 120, 105, 102, 0, 0])
  const tagged = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])
  assert.equal(sender.post({ ...photo, image: dataUrl(tagged) }).status, 200)
  assert.deepEqual(Buffer.from(sender.get(sender.list().photos[0].id).body as Uint8Array), jpeg)
})

test('per-minute quotas survive deletion, switching tournaments and reinitializing the gallery', t => {
  const { client, restart } = setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  for (let i = 0; i < 5; i++) assert.equal(client().post(entry).status, 200)
  assert.equal(client().remove(client().list().entries[0].id).status, 200)
  restart()
  assert.equal(client(guest, 'private-session-id', other).post(entry).status, 429)
  for (let i = 0; i < 25; i++) assert.equal(client(guest, 'new-' + i).post(entry).status, 200)
  assert.equal(client(guest, 'fresh').post(entry).status, 429)
  assert.equal(client(player).post(photo).status, 200)
  t.mock.timers.tick(60_000)
  assert.equal(client().post(entry).status, 200)
})

test('photo slots are bounded per tournament and reusable after deletion', t => {
  const { client } = setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const sender = client(admin)
  for (let i = 0; i < 300; i++) {
    t.mock.timers.tick(4_000)
    assert.equal(sender.post(photo).status, 200)
  }
  assert.equal(sender.post(photo).status, 409)
  assert.equal(sender.post(entry).status, 200)
  assert.equal(client(admin, 'second', other).post(photo).status, 200)
  assert.equal(sender.remove(sender.list().photos[0].id).status, 200)
  assert.equal(sender.post(photo).status, 200)
})
