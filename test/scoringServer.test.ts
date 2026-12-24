import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import type { State, TournamentScoring } from '../src/types.ts'

const original = { k: 15, single: 90, mixed: 120, double: 60, iterations: 500 }
const own: TournamentScoring = { mode: 'points', elo: { ...original, k: 21 } }

async function setup(t: TestContext) {
  const adminKey = 'test-scoring'
  const server = createServer({ database: ':memory:', demo: false, adminKey,
    updateFetch: async () => new Response(null, { status: 429 }),
  })
  t.after(() => { server.close() })
  let cookie = ''
  async function request(path: string, method = 'GET', body?: unknown, expected = 200) {
    const req = new IncomingMessage(new Socket())
    req.url = '/api/' + path
    req.method = method
    req.headers = { cookie, 'content-type': 'application/json' }
    if (body) req.push(Buffer.from(JSON.stringify(body)))
    req.push(null)
    const res = new ServerResponse(req)
    const reply = await new Promise<string>(resolve => {
      res.end = ((value: string) => { resolve(value); return res }) as typeof res.end
      server.emit('request', req, res)
    })
    assert.equal(res.statusCode, expected, method + ' ' + path + ': ' + reply)
    cookie = String(res.getHeader('Set-Cookie') || '').split(';')[0] || cookie
    return JSON.parse(reply)
  }
  await request('auth/admin', 'POST', { key: adminKey })
  const get = (): Promise<State> => request('state')
  const put = (state: unknown, status?: number): Promise<State> => request('state', 'PUT', state, status)
  return { request, get, put }
}

function fixture(state: State) {
  const players = ['a', 'b']
  const date = '2026-03-19'
  state.players = players.map(id => ({ id, name: id, image: '' }))
  state.settings = original
  state.tournaments = [{
    id: 'legacy', name: 'Old', date, players, kind: 'day', finished: false,
    rounds: [{ id: 'r', date, matches: [{ id: 'game', a: ['a'], b: ['b'], score: [5, 0] }] }],
  }, {
    id: 'local', name: 'New', date, players, kind: 'league', finished: false, rounds: [], scoring: own,
  }]
  return state
}

test('all-time edits retain former tournament Elo, local edits leave all-time settings alone', async t => {
  const { get, put, request } = await setup(t)
  const before = await put(fixture(await get()))
  const global = { ...original, k: 87, mixed: 50, iterations: 2000 }
  const changed = await put({ ...before, settings: global })
  const legacy = { mode: 'elo', elo: original }
  assert.equal(changed.version, before.version + 1)
  assert.deepEqual(changed.tournaments.map(c => c.scoring), [legacy, own])
  await put(before, 409)
  assert.deepEqual(await get(), changed)

  const local: TournamentScoring = { mode: 'winRate', elo: { ...original, double: 240 } }
  changed.tournaments[1].scoring = local
  const saved = await put(changed)
  assert.deepEqual(saved.settings, global)
  assert.deepEqual(saved.tournaments.map(c => c.scoring), [legacy, local])
  // An older client can omit scoring while saving unrelated changes.
  for (const cup of saved.tournaments) delete cup.scoring
  await put(saved)
  const match = saved.tournaments[0].rounds[0].matches[0]
  const corrected: State = await request('score', 'PATCH', { tournamentId: 'legacy', match, score: [2, 5] })
  assert.deepEqual(corrected.tournaments[0].rounds[0].matches[0].score, [2, 5])
  assert.deepEqual(corrected.tournaments.map(c => c.scoring), [legacy, local])
  const deleted: State = await request('tournament/delete', 'POST', { tournamentId: 'legacy', version: corrected.version })
  assert.deepEqual(deleted.tournaments, [changed.tournaments[1]])
  assert.deepEqual(deleted.settings, global)
})

test('imports keep explicit tournament scoring and reject invalid modes or Elo parameters even in points mode', async t => {
  const { get, put } = await setup(t)
  let state = await put(fixture(await get()))
  for (const mode of ['elo', 'winRate', 'goalDifference', 'points'] as const) {
    state.settings = { ...state.settings, k: state.settings.k + 1 }
    const scoring = { mode, elo: { ...original, k: 1, double: 300, iterations: 100 } }
    state.tournaments[0].scoring = scoring
    state = await put(state)
    assert.deepEqual(state.tournaments.map(c => c.scoring), [scoring, own])
  }
  for (const scoring of [
    null, {}, { mode: 'points' }, { ...own, mode: 'wins' },
    ...[{ k: 0 }, { k: 101 }, { double: 301 }, { single: 0 }, { mixed: 1.5 }, { iterations: 200 }]
      .map(change => ({ mode: 'points', elo: { ...original, ...change } })),
  ]) {
    const tournaments = [{ ...state.tournaments[0], scoring }, state.tournaments[1]]
    await put({ ...state, tournaments }, 400)
  }
  assert.deepEqual(await get(), state)
})

test('the HTTP handler preserves the updater rate-limit status', async t => {
  const { request } = await setup(t)
  const result = await request('updates', 'GET', undefined, 429)
  assert.match(result.error, /GitHub/)
})
