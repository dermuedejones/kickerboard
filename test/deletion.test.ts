import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createServer } from '../server.ts'
import type { State } from '../src/types.ts'

async function open(database: string) {
  const adminKey = 'deletion-test'
  const server = createServer({ database, demo: false, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  function device() {
    let cookie = ''
    return async (path: string, method = 'GET', body?: unknown, expected = 200) => {
      const response = await fetch(base + path, {
        method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await response.json()
      assert.equal(response.status, expected, method + ' ' + path + ': ' + (data.error || response.status))
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
      return data
    }
  }
  const admin = device()
  await admin('auth/admin', 'POST', { key: adminKey })
  return { admin, guest: device(), close: () => server[Symbol.asyncDispose]() }
}

test('deleting a tournament persists across restart and stale writes cannot restore its games', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'kicker-deletion-'))
  const database = join(dir, 'kicker.sqlite')
  let app: Awaited<ReturnType<typeof open>> | undefined
  t.after(async () => {
    await app?.close()
    await rm(dir, { recursive: true, force: true })
  })
  app = await open(database)
  const { admin, guest } = app
  const state: State = await admin('state')
  const date = '2026-03-19'
  const players = ['a', 'b', 'c', 'd']
  state.players = players.map(id => ({ id, name: id.toUpperCase(), image: '' }))
  // The same name, date and players must not cause another tournament to be deleted.
  state.tournaments = [{
    id: 'keep', name: 'Cup', date, kind: 'league', finished: true, players: ['a', 'b'],
    rounds: [{ id: 'final', date, matches: [{ id: 'kept', a: ['a'], b: ['b'], score: [5, 2] }] }],
  }, {
    id: 'remove', name: 'Cup', date, kind: 'day', finished: false, players, paused: ['d'],
    rounds: [
      { id: 'ended', date, ended: 'admin', sequential: true, matches: [
        { id: 'single', a: ['a'], b: ['b'], score: [5, 1] },
        { id: 'double', a: ['a', 'b'], b: ['c', 'd'], score: [3, 5] },
        { id: 'cancelled', a: ['c'], b: ['a'], score: null, skipped: true, cancelled: true },
      ] },
      { id: 'active', date, sequential: true, matches: [
        { id: 'mixed', a: ['b'], b: ['a', 'c'], score: [5, 4] },
        { id: 'skipped', a: ['c'], b: ['b'], score: null, skipped: true },
        { id: 'paused', a: ['a'], b: ['d'], score: null },
        { id: 'open', a: ['a'], b: ['b'], score: null },
      ] },
    ],
  }]
  const before: State = await admin('state', 'PUT', state)
  for (const [id, match] of [['keep', 'kept'], ['remove', 'mixed']]) {
    await admin('gallery/' + id, 'POST', { kind: 'entry', text: id })
    await admin('reactions/' + id, 'POST', { kind: 'match', id: match, emoji: '👍' })
  }
  const deletion = { tournamentId: 'remove', version: before.version }
  await guest('tournament/delete', 'POST', deletion, 403)
  await admin('tournament/delete', 'POST', { ...deletion, version: state.version }, 409)
  assert.deepEqual(await guest('state'), before)
  const expected = { ...before, version: before.version + 1, tournaments: [before.tournaments[0]] }
  assert.deepEqual(await admin('tournament/delete', 'POST', deletion), expected)
  await admin('state', 'PUT', before, 409)
  const match = before.tournaments[1].rounds[1].matches.at(-1)
  await admin('score', 'PATCH', { tournamentId: 'remove', match, score: [5, 2] }, 409)
  assert.deepEqual(await guest('state'), expected)

  await app.close()
  app = await open(database)
  assert.deepEqual(await app.guest('state'), expected)
  await app.guest('tournament-stats/remove', 'GET', undefined, 404)
  await app.guest('gallery/remove', 'GET', undefined, 404)
  // A 404 alone could hide orphaned rows. Check the persisted related data as well.
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    for (const table of ['gallery', 'reactions']) {
      const rows = db.prepare(`SELECT tournamentId FROM ${table}`).all()
      assert.deepEqual(rows.map(row => row.tournamentId), ['keep'])
    }
  } finally { db.close() }
})
