import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import type { State, TournamentStats } from '../src/types.ts'

const all = 'tournament-stats'
const single = all + '/cup'
const cup: TournamentStats = { id: 'cup', participants: 5, games: 3, goals: 24, photos: 0, entries: 0, reactions: 0 }
const other: TournamentStats = { id: 'other', participants: 2, games: 0, goals: 0, photos: 0, entries: 0, reactions: 0 }

async function setup(t: TestContext) {
  const adminKey = 'test-stats'
  const server = createServer({ database: ':memory:', demo: false, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  function device() {
    let cookie = ''
    return async (path: string, method = 'GET', body?: unknown, expected = 200, previous = '') => {
      const response = await fetch(base + path, {
        method, body: JSON.stringify(body),
        headers: { cookie, 'Content-Type': 'application/json', ...(previous && { 'If-None-Match': previous }) },
      })
      assert.equal(response.status, expected, method + ' ' + path)
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
      const text = await response.text()
      if (method === 'HEAD' || expected === 304) assert.equal(text, '')
      return { data: text && JSON.parse(text), tag: response.headers.get('etag') ?? '' }
    }
  }
  const admin = device()
  await admin('auth/admin', 'POST', { key: adminKey })
  const state: State = (await admin('state')).data
  const players = ['a', 'b', 'c', 'd', 'e']
  state.players = players.map(id => ({ id, name: 'Private name ' + id, image: '' }))
  const date = '2026-03-19'
  state.tournaments = [{
    id: 'cup', name: 'Test', date, kind: 'day', finished: false, players, paused: ['e'],
    rounds: [
      { id: 'first', date, matches: [{ id: 'double', a: ['a', 'b'], b: ['c', 'd'], score: [5, 3] }] },
      { id: 'second', date, sequential: true, matches: [
        { id: 'mixed', a: ['b'], b: ['a', 'd'], score: [2, 5] },
        { id: 'single', a: ['c'], b: ['b'], score: [5, 4] },
        { id: 'waiting', a: ['a'], b: ['b'], score: null },
        { id: 'paused', a: ['a'], b: ['e'], score: null },
        { id: 'skip', a: ['a'], b: ['d'], score: null, skipped: true },
        { id: 'cancel', a: ['d'], b: ['b'], score: null, skipped: true, cancelled: true },
      ] },
    ],
  }, { id: 'other', name: 'Second', date, kind: 'league', players: ['a', 'b'], finished: false, rounds: [] }]
  await admin('state', 'PUT', state)
  return { admin, guest: device(), player: device() }
}

test('single tournament totals are public, while bulk reads require an active admin even with a valid ETag', async t => {
  const { guest, admin, player } = await setup(t)
  const detail = await guest(single)
  assert.deepEqual(detail.data, { items: [cup] })
  assert.ok(detail.tag)
  assert.equal((await guest(single, 'HEAD')).tag, detail.tag)
  await guest(single, 'GET', undefined, 304, detail.tag)
  await guest(all + '/absent', 'GET', undefined, 404)
  await admin(single, 'POST', {}, 405)
  const bulk = await admin(all)
  assert.deepEqual(bulk.data, { items: [cup, other] })
  assert.ok(bulk.tag)
  await admin(all, 'HEAD', undefined, 304, bulk.tag)
  await guest(all, 'GET', undefined, 403, bulk.tag)
  await guest(all, 'HEAD', undefined, 403)
  const link = await admin('auth/link', 'POST', { playerId: 'a' })
  await player('auth/redeem', 'POST', link.data)
  await player(all, 'GET', undefined, 403)
  const invite = await admin('auth/admin-link', 'POST', { playerId: 'a' })
  await player('auth/redeem-admin', 'POST', invite.data)
  assert.deepEqual((await player(all)).data, bulk.data)
  await player('auth/admin-mode', 'POST', { enabled: false })
  await player(all, 'GET', undefined, 403, bulk.tag)
  assert.deepEqual((await player(single)).data, detail.data)
})

test('gallery, reactions, score corrections and deletions update only the affected statistics', async t => {
  const { guest, admin } = await setup(t)
  const before = await guest(single)
  const image = 'data:image/jpeg;base64,' + readFileSync(new URL('../public/images/lena.jpg', import.meta.url), 'base64')
  const photo = await admin('gallery/cup', 'POST', { kind: 'photo', image })
  const entry = await guest('gallery/cup', 'POST', { kind: 'entry', name: 'Private', text: 'Private post' })
  const gallery = await guest(single, 'GET', undefined, 200, before.tag)
  assert.deepEqual(gallery.data, { items: [{ ...cup, photos: 1, entries: 1 }] })
  for (const [kind, id] of [['tournament', 'cup'], ['match', 'double'], ['entry', entry.data.id], ['photo', photo.data.id]]) {
    await guest('reactions/cup', 'POST', { kind, id, emoji: '👍' })
  }
  await admin('reactions/cup', 'POST', { kind: 'photo', id: photo.data.id, emoji: '❤️' })
  const voted = await guest(single, 'GET', undefined, 200, gallery.tag)
  assert.deepEqual(voted.data, { items: [{ ...cup, photos: 1, entries: 1, reactions: 5 }] })
  await admin('gallery/other', 'POST', { kind: 'entry', text: 'Separate' })
  await guest(single, 'GET', undefined, 304, voted.tag)
  const bulk = await admin(all)
  assert.deepEqual(bulk.data, { items: [...voted.data.items, { ...other, entries: 1 }] })
  await admin('gallery/cup/' + photo.data.id, 'DELETE')
  await guest('reactions/cup', 'POST', { kind: 'tournament', id: 'cup', emoji: null })
  const reduced = await admin(all, 'GET', undefined, 200, bulk.tag)
  assert.deepEqual(reduced.data.items[0], { ...cup, entries: 1, reactions: 2 })
  const match = (await admin('state')).data.tournaments[0].rounds[0].matches[0]
  const saved = await admin('score', 'PATCH', { tournamentId: 'cup', match, score: [5, 0] })
  const corrected = await admin(all, 'GET', undefined, 200, reduced.tag)
  assert.deepEqual(corrected.data.items[0], { ...cup, goals: 21, entries: 1, reactions: 2 })
  saved.data.tournaments.shift()
  await admin('state', 'PUT', saved.data)
  await guest(single, 'GET', undefined, 404, voted.tag)
  assert.deepEqual((await admin(all)).data, { items: [{ ...other, entries: 1 }] })
})
