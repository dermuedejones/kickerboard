import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { queueDefaults, queued } from '../src/schedule.ts'
import type { Match, Session, State } from '../src/types.ts'

const adminKey = 'http-integration-test-key'

// Each device has its own cookie jar, including session rotations on approval.
function device(base: string) {
  let cookie = ''
  async function request(resource: string, method: string, body?: unknown, headers: Record<string,string> = {}) {
    const response = await fetch(base + '/api/' + resource, {
      method,
      headers: { 'Content-Type': 'application/json', cookie, ...headers },
      body: JSON.stringify(body),
    })
    const set = response.headers.getSetCookie()
    assert.ok(set.length <= 1)
    if (set.length) cookie = set[0].split(';')[0]
    return response
  }
  const get = async (): Promise<State> => (await request('state', 'GET')).json()
  const session = async (): Promise<Session> => (await (await request('session', 'GET')).json()).session
  const post = (resource: string, body: unknown) => request(resource, 'POST', body)
  const put = (state: unknown) => request('state', 'PUT', state)
  const patch = (match: Match, score: unknown, options: Record<string, unknown> = {}) =>
    request('score', 'PATCH', { tournamentId: 'cup', match, score, ...options })
  return { get, put, patch, session, post, request }
}

async function open(t: TestContext, options: Parameters<typeof createServer>[0] = {}) {
  const server = createServer({ database: ':memory:', demo: false, ...options, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}`
  const close = async () => {
    if (server.listening) await server[Symbol.asyncDispose]()
  }
  t.after(close)
  const admin = device(base)
  assert.equal((await admin.post('auth/admin', { key: adminKey })).status, 200)
  async function connect(playerId: string) {
    const { token } = await (await admin.post('auth/link', { playerId })).json()
    const member = device(base)
    assert.equal((await member.post('auth/redeem', { token })).status, 200)
    assert.equal((await member.session()).playerId, playerId)
    return member
  }
  return { base, close, connect, ...admin }
}

function populate(state: State) {
  const ids = ['a', 'b', 'c', 'd']
  state.players = ids.map(id => ({ id, name: id.toUpperCase(), image: '' }))
  const date = '2026-01-31'
  state.tournaments = [{
    id: 'cup', name: 'Test-Cup', kind: 'day', finished: false, date, players: ids,
    rounds: [{ id: 'r1', date, matches: [{ id: 'm1', a: ['a'], b: ['b', 'c'], score: [0, 5] }] }],
  }]
  return state
}

test('admin mode controls server permissions without replacing the player or publishing the grant', async t => {
  const owner = await open(t)
  assert.ok((await owner.put(populate(await owner.get()))).ok)
  const player = await owner.connect('d')
  const other = await owner.connect('a')
  const snapshot = await owner.get()
  const {token} = await (await owner.post('auth/admin-link',{playerId:'d'})).json()
  assert.ok(token)
  assert.equal((await other.post('auth/redeem-admin',{token})).status,403)
  assert.equal((await player.post('auth/redeem-admin',{token})).status,200)
  assert.equal((await player.post('auth/admin-link',{playerId:'a'})).status,403)
  assert.equal((await player.post('auth/revoke-admin',{playerId:'d'})).status,403)
  assert.deepEqual(await other.get(),snapshot)
  assert.equal((await other.session()).adminAccess,undefined)
  assert.equal((await player.session()).playerId,'d')
  assert.equal((await player.session()).admin,true)
  assert.ok((await player.request('push','GET')).ok)
  assert.ok((await player.request('art','GET')).ok)
  assert.ok((await player.patch(snapshot.tournaments[0].rounds[0].matches[0],[5,4])).ok)
  assert.ok((await player.post('player/pause',{tournamentId:'cup',pause:true})).ok)
  assert.ok((await player.post('auth/admin-mode',{enabled:false})).ok)
  const paused = await player.get()
  assert.deepEqual(paused.tournaments[0].paused,['d'])
  assert.equal((await player.put(paused)).status,403)
  assert.equal((await player.patch(paused.tournaments[0].rounds[0].matches[0],[0,5])).status,403)
  assert.equal((await player.post('round',{tournamentId:'cup',action:'start'})).status,403)
  assert.equal((await player.request('art','GET')).status,403)
  assert.equal((await player.request('camera/cup/host','GET')).status,403)
  assert.equal((await player.post('auth/link',{playerId:'a'})).status,403)
  assert.ok((await player.post('player/pause',{tournamentId:'cup',pause:false})).ok)
  assert.ok((await player.post('auth/admin-mode',{enabled:true})).ok)
  assert.ok((await player.put(await player.get())).ok)
  assert.ok((await owner.post('auth/revoke-admin',{playerId:'d'})).ok)
  assert.equal((await player.put(await player.get())).status,403)
  assert.equal((await player.post('auth/admin-mode',{enabled:true})).status,403)
  assert.equal((await player.session()).playerId,'d')
})

test('a late join and a new draw are visible across devices, stale writes conflict', async t => {
  const { base, get, put } = await open(t)
  const initial = await get()
  assert.deepEqual(initial.players, [])
  assert.deepEqual(initial.tournaments, [])
  const next = populate(initial)
  const round = next.tournaments[0].rounds.pop()!
  next.tournaments[0].players = ['a', 'b']
  assert.equal((await put(next)).status, 200)

  const updated = await get()
  updated.tournaments[0].players.push('c')
  updated.tournaments[0].rounds.push(round)
  const attempts = await Promise.all([put(updated), put(updated)])
  assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409])
  const version = initial.version + 2
  assert.deepEqual(await get(), { ...updated, version })
  assert.deepEqual(await (await fetch(base + '/api/version')).json(), { version })
})

test('parallel score requests merge different games and reject a second edit of the same game', async t => {
  const { get, put, patch } = await open(t)
  const state = populate(await get())
  const rounds = state.tournaments[0].rounds
  const first = rounds[0].matches[0]
  const second = { id: 'm2', a: ['a'], b: ['d'], score: null }
  rounds.push({ id: 'r2', date: rounds[0].date, matches: [second] })
  const initial: State = await (await put(state)).json()

  const before = Date.now()
  const attempts = await Promise.all([patch(first, [5, 3]), patch(second, [1, 5])])
  assert.deepEqual(attempts.map(r => r.status), [200, 200])
  const saved: State[] = await Promise.all(attempts.map(r => r.json()))
  saved.sort((a, b) => a.version - b.version)
  assert.equal(saved[0].version, initial.version + 1)
  initial.version += 2
  initial.tournaments[0].rounds[0].matches[0].score = [5, 3]
  initial.tournaments[0].rounds[1].matches[0].score = [1, 5]
  const playedAt = saved[1].tournaments[0].rounds[1].matches[0].playedAt
  assert.ok(playedAt && playedAt >= before && playedAt <= Date.now())
  initial.tournaments[0].rounds[1].matches[0].playedAt = playedAt
  assert.deepEqual(saved[1], initial)
  assert.deepEqual(await get(), initial)

  const latest = initial.tournaments[0].rounds[0].matches[0]
  const competing = await Promise.all([patch(latest, [5, 2]), patch(latest, [3, 5])])
  assert.deepEqual(competing.map(r => r.status).sort(), [200, 409])
  const winner: State = await competing.find(r => r.ok)!.json()
  assert.equal(winner.version, initial.version + 1)
  assert.deepEqual(await get(), winner)
  const clear = await patch(winner.tournaments[0].rounds[0].matches[0], null)
  assert.equal(clear.status, 200)
  assert.equal((await get()).tournaments[0].rounds[0].matches[0].score, null)
})

test('score updates check tournament, exact lineups, original result and new score', async t => {
  const { get, put, patch } = await open(t)
  const state: State = await (await put(populate(await get()))).json()
  const game = state.tournaments[0].rounds[0].matches[0]
  for (const stale of [
    { ...game, id: 'missing' },
    { ...game, a: ['d'] },
    { ...game, b: ['c', 'b'] },
    { ...game, score: null },
  ]) {
    const response = await patch(stale, [5, 3])
    assert.equal(response.status, 409)
    assert.ok((await response.json()).error)
  }
  assert.equal((await patch(game, [5, 3], { tournamentId: 'other' })).status, 409)
  for (const invalid of [[5, 5], [4, 3], [6, 5], [5, -1], [1.5, 5], [5], undefined]) {
    assert.equal((await patch(game, invalid)).status, 400)
  }
  assert.deepEqual(await get(), state)
  state.tournaments[0].finished = true
  const finished: State = await (await put(state)).json()
  assert.equal((await patch(game, [5, 3])).status, 409)
  assert.deepEqual(await get(), finished)
})

test('admin corrections in a finished legacy tournament require explicit confirmation and keep it finished', async t => {
  const admin = await open(t)
  const state = populate(await admin.get())
  state.tournaments[0].finished = true
  assert.ok((await admin.put(state)).ok)
  const player = await admin.connect('a')
  const match = state.tournaments[0].rounds[0].matches[0]
  const options = { tournamentFinished: true, roundEnded: false }
  assert.equal((await player.patch(match, [5, 3], options)).status, 403)
  assert.equal((await admin.patch(match, null, { roundEnded: false })).status, 409)
  assert.ok((await admin.patch(match, [5, 3], options)).ok)
  const corrected = (await admin.get()).tournaments[0].rounds[0].matches[0]
  assert.deepEqual(corrected.score, [5, 3])
  assert.ok((await admin.patch(corrected, null, options)).ok)
  const cleared = await admin.get()
  const cup = cleared.tournaments[0]
  const removed = cup.rounds[0].matches[0]
  assert.deepEqual(removed, { ...corrected, score: null, skipped: true, scoreRemoved: true })
  assert.equal(cup.finished, true)
  assert.deepEqual(queued(cup), [])
  assert.ok((await admin.put(cleared)).ok, 'a backup with a removed score remains valid')
  assert.equal((await admin.patch(removed, [5, 1])).status, 409)
  assert.ok((await admin.patch(removed, [5, 1], options)).ok)
  const restored = (await admin.get()).tournaments[0]
  assert.equal(restored.finished, true)
  assert.deepEqual(restored.rounds[0].matches[0], { ...match, score: [5, 1] })
})

test('invalid correction metadata is rejected on score edits and backup imports', async t => {
  const { get, put, patch } = await open(t)
  const state: State = await (await put(populate(await get()))).json()
  const game = state.tournaments[0].rounds[0].matches[0]
  for (const flags of [{ tournamentFinished: 'false' }, { lateEntry: 'true' }]) {
    assert.equal((await patch(game, [5, 3], flags)).status, 400)
  }
  for (const flags of [
    { scoreRemoved: true },
    { score: null, scoreRemoved: true },
    { score: null, skipped: true, scoreRemoved: 'true' },
    { score: null, skipped: true, scoreRemoved: true, cancelled: true },
  ]) {
    const invalid = structuredClone(state)
    Object.assign(invalid.tournaments[0].rounds[0].matches[0], flags)
    assert.equal((await put(invalid)).status, 400)
  }
  assert.deepEqual(await get(), state)
})

test('malformed scores, invalid rosters and invalid settings never replace the state', async t => {
  const { get, put } = await open(t)
  const initial = await get()
  const state = populate(structuredClone(initial))
  const cup = state.tournaments[0]
  const game = cup.rounds[0].matches[0]
  const reject = async (value: unknown) => {
    const response = await put(value)
    assert.equal(response.status, 400)
    assert.ok((await response.json()).error)
  }
  for (const score of [[5, 5], [4, 3], [6, 5], [-1, 5], [5, 0.1], [5], [5, 1, 0]]) {
    Object.assign(game, { score })
    await reject(state)
  }
  game.score = null
  cup.finished = true
  await reject(state)
  game.score = [5, 4]
  for (const team of [[], ['a'], ['b', 'b'], ['e'], ['b', 'c', 'd']]) {
    game.b = team
    await reject(state)
  }
  game.b = ['b', 'c']
  await reject({ ...state, players: state.players.slice(1) })
  await reject({ ...state, players: [null] })
  await reject({ ...state, tournaments: [{ ...cup, players: ['a'] }] })
  await reject({ ...state, settings: { ...state.settings, k: 101 } })
  await reject({ ...state, settings: { ...state.settings, double: 0 } })
  await reject({ ...state, settings: { ...state.settings, iterations: 50 } })
  assert.deepEqual(await get(), initial)
  assert.equal((await put(state)).status, 200)
})

test('rejects invalid JSON and requests from other origins', async t => {
  const { base } = await open(t)
  const url = base + '/api/state'
  const headers = { 'content-type': 'application/json' }
  assert.equal((await fetch(url, { method: 'PUT', body: 'text' })).status, 415)
  assert.equal((await fetch(url, { method: 'PUT', body: '{', headers })).status, 400)
  assert.equal((await fetch(url, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  for (const origin of ['https://other.invalid', 'null']) {
    const response = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { ...headers, origin }, body: '{}' })
    assert.equal(response.status, 403)
  }
})

test('open registration binds the new player and existing players can join only open tournaments', async t => {
  const admin = await open(t)
  const browser = device(admin.base)
  const state = populate(await admin.get())
  state.tournaments.push({ ...state.tournaments[0], id: 'later', rounds: [], players: ['a', 'b'] })
  const form = { tournamentId: 'cup', name: 'Helen', nickname: 'Fuchs', image: '' }
  assert.equal((await browser.put(state)).status, 403)
  const closed: State = await (await admin.put(state)).json()
  assert.equal((await browser.post('player/register', form)).status, 403)
  assert.deepEqual(await admin.get(), closed)
  closed.tournaments[0].registration = true
  assert.equal((await admin.put(closed)).status, 200)
  assert.equal((await browser.post('player/register', { ...form, name: '  Ａ ' })).status, 400)
  assert.equal((await browser.post('player/register', form)).status, 200)
  const { playerId } = await browser.session()
  assert.ok(playerId)
  const joined = await admin.get()
  assert.equal(joined.players.length, 5)
  assert.equal(joined.tournaments[0].players.at(-1), playerId)
  assert.equal((await browser.post('player/register', form)).status, 403)
  assert.equal((await browser.post('player/profile', { nickname: 'a', image: '' })).status, 400)
  assert.equal((await browser.post('player/profile', {
    name: 'Changed', playerId: 'a', nickname: ' Torwart ', image: '/images/lena.jpg',
  })).status, 200)
  const updated = await admin.get()
  assert.deepEqual(updated.players[0], joined.players[0])
  assert.deepEqual(updated.players.at(-1), { id: playerId, name: 'Helen', nickname: 'Torwart', image: '/images/lena.jpg' })
  const later = { tournamentId: 'later' }
  assert.equal((await browser.post('player/join', later)).status, 403)
  updated.tournaments[1].registration = true
  assert.equal((await admin.put(updated)).status, 200)
  assert.equal((await browser.post('player/join', later)).status, 200)
  assert.equal((await browser.post('player/join', later)).status, 400)
  assert.deepEqual((await admin.get()).tournaments[1].players, ['a', 'b', playerId])
})

test('profile edits merge independent fields, preserve concurrent updates and reject a switched session', async t => {
  const admin = await open(t)
  assert.ok((await admin.put(populate(await admin.get()))).ok)
  const member = await admin.connect('a')
  const edit = (changes: unknown) => member.post('player/profile', { id: 'a', changes })
  const image = '/images/lena.jpg'
  const state = await admin.get()
  state.players[0].image = image
  assert.ok((await admin.put(state)).ok)
  // The member's form had no photo when opened. Preserve the admin's newer photo.
  const nickname = { from: '', to: '  Tiger  ' }
  assert.equal((await edit({ nickname })).status, 200)
  assert.deepEqual((await admin.get()).players[0], { id: 'a', name: 'A', nickname: 'Tiger', image })
  const snapshot = await admin.get()
  const stale = await edit({ nickname: { from: 'Tiger', to: 'Fox' }, image: { from: '', to: '/images/anna.jpg' } })
  assert.equal(stale.status, 409)
  assert.match((await stale.json()).error, /Spielerfoto/)
  assert.equal((await edit({ nickname: { from: '', to: 'Fox' } })).status, 409)
  assert.equal((await edit({ nickname: { from: 'Tiger', to: 'B' } })).status, 400)
  for (const payload of [null, {}, { name: nickname }, { nickname: { to: 'Fox' } }, { image: { from: image, to: null } }]) {
    assert.equal((await edit(payload)).status, 400)
  }
  assert.equal((await member.post('player/profile', { changes: { nickname } })).status, 400)
  const other = await admin.connect('b')
  for (const body of [{ id: 'a', changes: { nickname } }, { id: 'a', nickname: 'Fox', image }]) {
    assert.equal((await other.post('player/profile', body)).status, 409)
  }
  assert.deepEqual(await admin.get(), snapshot)

  const large = 'data:image/jpeg;base64,' + 'A'.repeat(249976)
  assert.ok((await edit({ image: { from: image, to: large } })).ok)
  assert.ok((await edit({ image: { from: large, to: large.slice(0, -1) + 'B' } })).ok)
  assert.equal((await admin.get()).players[0].nickname, 'Tiger')
})

test('members enter only their own unpaused games, corrections and clearing require admin', async t => {
  const admin = await open(t)
  const guest = device(admin.base)
  const state = populate(await admin.get())
  const game = state.tournaments[0].rounds[0].matches[0]
  game.score = null
  assert.equal((await admin.put(state)).status, 200)
  const participant = await admin.connect('b')
  const spectator = await admin.connect('d')
  assert.equal((await guest.patch(game, [5, 2])).status, 403)
  assert.equal((await spectator.patch(game, [5, 2])).status, 403)
  assert.equal((await participant.put(await admin.get())).status, 403)
  const pause = { tournamentId: 'cup', playerId: 'd', pause: true }
  assert.equal((await participant.post('player/pause', pause)).status, 200)
  assert.deepEqual((await admin.get()).tournaments[0].paused, ['b'])
  assert.equal((await participant.patch(game, [5, 2])).status, 400)
  assert.equal((await participant.post('player/pause', { ...pause, pause: false })).status, 200)
  assert.equal((await participant.patch(game, [5, 2])).status, 200)
  const current = async () => (await admin.get()).tournaments[0].rounds[0].matches[0]
  const played = await current()
  assert.ok(played.playedAt)
  assert.equal((await participant.patch(played, [2, 5])).status, 403)
  assert.equal((await participant.patch(played, null)).status, 403)
  assert.equal((await admin.patch(played, [2, 5])).status, 200)
  const corrected = await current()
  assert.deepEqual(corrected, { ...played, score: [2, 5] })
  assert.equal((await admin.patch(corrected, null)).status, 200)
  assert.deepEqual(await current(), game)
})

test('rolling queue refills after scoring and pauses, respects the game cap and stops', async t => {
  const admin = await open(t)
  const state = populate(await admin.get())
  const cup = state.tournaments[0]
  cup.rounds = []
  cup.queue = { ...queueDefaults, mode: 'rolling', format: 'single', running: true, window: 2, limit: 4 }
  assert.equal((await admin.put(state)).status, 200)
  const current = async () => (await admin.get()).tournaments[0]
  const initial = await current()
  assert.ok(initial.queue?.startedAt)
  assert.equal(initial.rounds.length, 1)
  assert.equal(initial.rounds[0].matches.length, 2)
  const [first] = queued(initial)
  const id = first.a[0]
  const player = await admin.connect(id)
  const pause = (pause: boolean) => player.post('player/pause', { tournamentId: 'cup', pause })
  assert.equal((await pause(true)).status, 200)
  const paused = await current()
  assert.equal(queued(paused).length, 2)
  assert.ok(queued(paused).every(m => ![...m.a, ...m.b].includes(id)))
  assert.equal((await pause(false)).status, 200)
  assert.equal(queued(await current())[0].id, first.id)
  for (let played = 1; played <= 4; played++) {
    const [next] = queued(await current())
    assert.equal((await admin.patch(next, [5, 4])).status, 200)
    const after = await current()
    assert.equal(queued(after).length, Math.min(2, 4 - played))
    assert.equal(after.queue?.running, played < 4)
  }
  const final = await current()
  assert.equal(final.rounds.length, 1)
  assert.equal(final.rounds[0].id, initial.rounds[0].id)
  assert.equal(final.rounds[0].matches.length, 4)
})

test('a permanently skipped match stays closed after the player returns', async t => {
  const admin = await open(t)
  const state = populate(await admin.get())
  const cup = state.tournaments[0]
  cup.queue = { ...queueDefaults, mode: 'rolling', format: 'single', running: true, pause: 'skip', window: 1 }
  const first = cup.rounds[0].matches[0]
  first.score = null
  assert.equal((await admin.put(state)).status, 200)
  const player = await admin.connect('a')
  for (const pause of [true, false]) {
    assert.equal((await player.post('player/pause', { tournamentId: 'cup', pause })).status, 200)
  }
  const updated = (await admin.get()).tournaments[0]
  assert.equal(updated.rounds[0].matches[0].skipped, true)
  assert.equal(queued(updated).length, 1)
  assert.notEqual(queued(updated)[0].id, first.id)
  assert.equal((await admin.patch(first, [5, 3])).status, 409)
})

test('an approved claim transfers profile access and leaves the public game state untouched', async t => {
  const admin = await open(t)
  const claimant = device(admin.base)
  const state = populate(await admin.get())
  state.tournaments[0].registration = true
  const original: State = await (await admin.put(state)).json()
  const old = await admin.connect('c')
  const claim = { playerId: 'c', note: 'Neues Handy' }
  assert.equal((await claimant.post('auth/claim', claim)).status, 200)
  assert.equal((await claimant.session()).pending, 'c')
  assert.equal((await claimant.post('player/register', { tournamentId: 'cup', name: 'Neu', nickname: '', image: '' })).status, 403)
  const { requests } = await admin.session()
  assert.equal(requests[0].note, claim.note)
  assert.deepEqual((await old.session()).requests, [])
  const answer = { id: requests[0].id, approve: true }
  assert.equal((await claimant.post('auth/resolve', answer)).status, 403)
  assert.equal((await admin.post('auth/resolve', answer)).status, 200)
  assert.equal((await claimant.session()).playerId, 'c')
  // The next request must use the rotated cookie returned by the first session poll.
  assert.equal((await claimant.session()).playerId, 'c', 'approval persists after rotating the cookie')
  assert.equal((await old.session()).playerId, null)
  assert.deepEqual(await claimant.get(), original)
})

test('serves the app only from its build directory and keeps saved data across restarts', async t => {
  const dir = await mkdtemp('.kicker-test-')
  const database = join(dir, 'data', 'kicker.sqlite')
  const root = join(dir, 'dist')
  try {
    await mkdir(root)
    await writeFile(join(root, 'index.html'), 'Kickerboard')
    await writeFile(join(dir, 'private.json'), '{}')
    const first = await open(t, { database, demo: true, root })
    assert.equal(await (await fetch(first.base + '/')).text(), 'Kickerboard')
    assert.equal((await fetch(first.base + '/..%2fprivate.json')).status, 404)
    const demo = await first.get()
    assert.ok(demo.players.length > 0)
    const saved = await (await first.put(populate(demo))).json()
    await first.close()
    const second = await open(t, { database, demo: false, root })
    assert.deepEqual(await second.get(), saved)
    await second.close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('only explicit sequential rounds can reuse players, at most once per match', async t => {
  const { get, put } = await open(t)
  const state = populate(await get())
  const round = state.tournaments[0].rounds[0]
  round.matches.push({ id: 'm2', a: ['a'], b: ['d'], score: null })
  assert.equal((await put(state)).status, 400)
  round.sequential = true
  round.matches[1].b.push('a')
  assert.equal((await put(state)).status, 400)
  round.matches[1].b.pop()
  const original = round.matches
  round.matches = Array.from({length:101}, (_,i) => ({...original[1],id:'match-' + i}))
  assert.equal((await put(state)).status, 400)
  round.matches.pop()
  assert.equal((await put(state)).status, 200)
  assert.deepEqual((await get()).tournaments[0].rounds[0], round)
})

test('host capture requires a local admin and a discovered camera, and stops when the tournament ends', async t => {
  const jpeg = readFileSync(new URL('../public/images/anna.jpg', import.meta.url))
  const camera = {id:'camera', name:'Webcam'}
  let scans = 0
  let starts = 0
  let stops = 0
  let stale: ((frame:Buffer)=>void) | undefined
  const admin = await open(t, {cameraSource:{
    async list() { scans++; return [camera] },
    capture(device,onFrame) {
      assert.equal(device, camera)
      starts++
      stale = onFrame
      queueMicrotask(() => onFrame(jpeg))
      return () => { stops++ }
    },
  }})
  await admin.put(populate(await admin.get()))
  const guest = device(admin.base)
  const path = 'camera/cup'
  const host = path + '/host'
  const forwarded = {'x-forwarded-for':'192.168.1.20'}
  const command = (action: string, id?: string) => admin.post(host,{action,id})
  assert.equal((await guest.request(host,'GET')).status,403)
  assert.equal((await guest.post(host,{action:'list'})).status,403)
  assert.equal((await admin.request(host,'POST',{action:'list'},forwarded)).status,403)
  assert.equal(scans,0)
  assert.equal((await command('preview',camera.id)).status,400)
  assert.equal((await command('list')).status,200)
  assert.equal((await command('preview','unknown')).status,400)
  assert.equal((await command('publish')).status,409)
  assert.equal(starts,0)
  assert.equal((await command('preview',camera.id)).status,200)
  assert.equal((await admin.request(path,'GET')).status,200)
  assert.equal((await admin.request(path + '?public=1','GET')).status,204)
  assert.equal((await admin.request(path,'GET',undefined,forwarded)).status,204)
  assert.deepEqual(await (await admin.request(host,'GET',undefined,forwarded)).json(),{allowed:false,phase:'off'})
  assert.equal((await guest.request(path,'GET')).status,204)
  assert.equal((await admin.request(path,'PUT')).status,409)
  assert.equal((await admin.request(host,'POST',{action:'publish'},forwarded)).status,403)
  assert.equal((await guest.post(host,{action:'publish'})).status,403)
  assert.equal((await command('publish')).status,200)
  assert.equal((await admin.post(host,{action:'stop',previewOnly:true})).status,200)
  assert.equal(stops,0)
  assert.deepEqual(Buffer.from(await (await guest.request(path,'GET')).arrayBuffer()),jpeg)
  const current = await admin.get()
  current.tournaments[0].finished = true
  assert.equal((await admin.put(current)).status,200)
  assert.equal(stops,1)
  stale?.(jpeg)
  assert.equal((await guest.request(path,'GET')).status,404)
  const reopened = await admin.get()
  reopened.tournaments[0].finished = false
  await admin.put(reopened)
  assert.equal((await guest.request(path,'GET')).status,204)
  assert.equal((await command('preview',camera.id)).status,200)
  await admin.close()
  assert.equal(stops,2)
})

test('host preview expires and capture failures release the feed without exposing details to guests', async t => {
  const jpeg = readFileSync(new URL('../public/images/anna.jpg', import.meta.url))
  let stopped = 0
  const admin = await open(t, {cameraSource:{
    async list() { return [{id:'usb',name:'USB'}] },
    capture(_,onFrame,onError) {
      if (!stopped) onFrame(jpeg)
      else queueMicrotask(() => onError('Kamera belegt'))
      return () => { stopped++ }
    },
  }})
  await admin.put(populate(await admin.get()))
  const path = 'camera/cup/host'
  const preview = () => admin.post(path,{action:'preview',id:'usb'})
  await admin.post(path,{action:'list'})
  t.mock.timers.enable({apis:['setTimeout']})
  assert.equal((await preview()).status,200)
  t.mock.timers.tick(60_001)
  assert.equal(stopped,1)
  assert.equal((await admin.post(path,{action:'publish'})).status,409)
  const response = await preview()
  assert.equal(response.status,503)
  assert.equal((await response.json()).error,'Kamera belegt')
  assert.equal(stopped,2)
  assert.deepEqual(await (await admin.request(path,'GET',undefined,{'forwarded':'for=192.168.0.2'})).json(),{allowed:false,phase:'off'})
  assert.equal((await admin.request('camera/cup','PUT')).status,200)
})

test('only admins see key availability and submit art, manual keys override the server without leaking either', async t=>{
  const previous = process.env.OPENAI_API_KEY
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  })
  delete process.env.OPENAI_API_KEY
  const admin = await open(t)
  const guest = device(admin.base)
  assert.deepEqual(await (await admin.request('art','GET')).json(),{configured:false})
  assert.equal((await admin.post('art',{prompt:'Cup'})).status,400)
  assert.equal((await admin.post('art',{kind:'icon',prompt:'Symbol',key:'ignored'})).status,400)
  process.env.OPENAI_API_KEY=' test-server-key '
  const nativeRequest = globalThis.fetch
  const credentials:string[]=[]
  t.mock.method(globalThis,'fetch',(input:Parameters<typeof fetch>[0],options?:RequestInit)=>{
    if (String(input).startsWith(admin.base+'/api/')) return nativeRequest(input,options)
    assert.equal(input,'https://api.openai.com/v1/images/generations')
    credentials.push(new Headers(options?.headers).get('authorization')!)
    return Promise.resolve(Response.json({data:[{b64_json:'/9j/2Q=='}]}))
  })
  assert.equal((await guest.request('art','GET')).status,403)
  assert.equal((await guest.post('art',{prompt:'Cup'})).status,403)
  assert.deepEqual(await (await admin.request('art','GET')).json(),{configured:true})
  assert.deepEqual(credentials,[])
  for(const key of ['', ' test-manual-key ']){
    const response=await admin.post('art',{prompt:'Cup',key})
    assert.equal(response.status,200)
    assert.deepEqual(await response.json(),{image:'data:image/jpeg;base64,/9j/2Q=='})
  }
  assert.deepEqual(credentials,['Bearer test-server-key','Bearer test-manual-key'])
  const icon = await admin.post('art',{kind:'icon',prompt:'Symbol',key:'ignored'})
  assert.deepEqual(await icon.json(),{image:'data:image/png;base64,/9j/2Q=='})
  assert.equal(credentials.at(-1),'Bearer test-server-key')
  assert.doesNotMatch(JSON.stringify(await admin.get()),/test-(server|manual)-key/)
})

test('site identity is admin-only, safely rendered, shared and independent of match data',async t=>{
  const dir = await mkdtemp('.kicker-test-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const options = {database:join(dir,'app.sqlite'),root:dir,demo:true}
  await writeFile(join(dir,'index.html'),readFileSync('index.html'))
  await writeFile(join(dir,'manifest.webmanifest'),readFileSync('public/manifest.webmanifest'))
  const owner = await open(t,options)
  const original = await owner.get()
  const guest = device(owner.base)
  const player = await owner.connect(original.players[0].id)
  const title = 'Cup & Team </title><b> $&'
  const change = {title,revision:0}
  assert.equal((await guest.post('branding',change)).status,403)
  assert.equal((await player.post('branding',change)).status,403)
  assert.equal((await owner.request('branding','POST',change,{origin:'https://invalid.example'})).status,403)
  assert.equal((await owner.post('branding',{...change,icons:{small:'a',large:'b'}})).status,400)
  const saved = await owner.post('branding',change)
  assert.deepEqual(await saved.json(),{title,revision:1,icon:''})
  assert.equal((await owner.post('branding',change)).status,409)
  assert.deepEqual(await owner.get(),original)
  await owner.close()
  const reopened = await open(t,options)
  const html = await (await fetch(reopened.base)).text()
  assert.ok(html.includes('<title>Cup &amp; Team &lt;/title&gt;&lt;b&gt; $&amp;</title>'))
  assert.ok(!html.includes('</title><b>'))
  const manifest = await (await fetch(reopened.base+'/manifest.webmanifest')).json()
  assert.equal(manifest.name,title)
  assert.equal(manifest.short_name,title)
  assert.equal((await (await reopened.request('session','GET')).json()).branding.title,title)
})

test('round lifecycle is admin-only and rejects stale end requests after a new score', async t=>{
  const admin = await open(t)
  const state = populate(await admin.get())
  const cup = state.tournaments[0]
  cup.rounds = []
  cup.queue = {...queueDefaults, mode:'rolling',window:2}
  const current: State = await (await admin.put(state)).json()
  const send = (action:string,version:number)=>({action,tournamentId:cup.id,version})
  const guest = device(admin.base)
  assert.equal((await guest.post('round',send('start',current.version))).status,403)
  const start = await admin.post('round',send('start',current.version))
  assert.equal(start.status,200)
  const started:State = await start.json()
  const first = started.tournaments[0].rounds[0]
  assert.equal(first.matches.length,2)
  assert.equal((await guest.post('round',send('pause',started.version))).status,403)
  const result = await admin.patch(first.matches[0],[5,4])
  assert.equal(result.status,200)
  assert.equal((await admin.post('round',send('end',started.version))).status,409)
  const updated = await admin.get()
  assert.equal(updated.tournaments[0].rounds[0].matches.length,3)
  assert.equal(updated.tournaments[0].queue?.running,true)
  const ended = await admin.post('round',send('end',updated.version))
  assert.equal(ended.status,200)
  const done:State = await ended.json()
  const round = done.tournaments[0].rounds[0]
  assert.equal(round.id,first.id)
  assert.equal(round.ended,'admin')
  assert.deepEqual(round.matches[0].score,[5,4])
  assert.ok(round.matches.slice(1).every(m=>m.skipped && m.cancelled))
  assert.equal((await admin.post('round',send('resume',done.version))).status,409)
})

test('a stale score removal cannot clear a result after another admin ends the round', async t => {
  const admin = await open(t)
  const editor = device(admin.base)
  assert.ok((await editor.post('auth/admin', { key: adminKey })).ok)
  const state = populate(await admin.get())
  const setup = state.tournaments[0].rounds[0]
  setup.sequential = true
  setup.matches[0].playedAt = Date.now()
  setup.matches.push({ id: 'pending', a: ['a'], b: ['d'], score: null })
  assert.ok((await admin.put(state)).ok)
  const before = await editor.get()
  const round = before.tournaments[0].rounds[0]
  const match = round.matches[0]
  const end = await admin.post('round', { action: 'end', tournamentId: 'cup', roundId: round.id, version: before.version })
  assert.ok(end.ok)
  const closed: State = await end.json()
  const conflict = await editor.patch(match, null, { roundEnded: !!round.ended })
  assert.equal(conflict.status, 409)
  assert.match((await conflict.json()).error, /beendet.*erneut/)
  assert.equal((await editor.patch(match, null)).status, 409)
  assert.equal((await editor.request('score', 'PATCH', { tournamentId: 'cup', match, score: null, roundEnded: 'true' })).status, 400)
  assert.deepEqual(await editor.get(), closed)

  // A restore can also undo the closure while the confirmation is open.
  assert.ok((await admin.put({ ...before, version: closed.version })).ok)
  assert.equal((await editor.patch(match, null, { roundEnded: true })).status, 409)
  assert.deepEqual((await editor.get()).tournaments[0].rounds[0], round)
  assert.ok((await editor.patch(match, null, { roundEnded: false })).ok)
  const reopened = (await editor.get()).tournaments[0].rounds[0].matches[0]
  assert.equal(reopened.score, null)
  assert.ok(!reopened.cancelled && !reopened.skipped)
})

test('ending a manual round cancels only its unplayed games and permits score corrections', async t => {
  const admin = await open(t)
  const state = populate(await admin.get())
  const cup = state.tournaments[0]
  cup.paused = ['d']
  const first = cup.rounds[0]
  first.sequential = true
  first.matches[0].playedAt = Date.now() - 1_000
  first.matches.push(
    { id: 'open', a: ['a'], b: ['c'], score: null },
    { id: 'postponed', a: ['a'], b: ['d'], score: null },
    { id: 'skipped', a: ['b'], b: ['c'], score: null, skipped: true },
  )
  cup.rounds.push({ id: 'r2', date: cup.date, matches: [{ id: 'later', a: ['a'], b: ['b'], score: null }] })
  const before: State = await (await admin.put(state)).json()
  const command = { action: 'end', roundId: 'r1', tournamentId: 'cup', version: before.version }
  assert.equal((await device(admin.base).post('round', command)).status, 403)
  assert.equal((await admin.post('round', { ...command, version: before.version - 1 })).status, 409)
  assert.deepEqual(await admin.get(), before)
  const end = await admin.post('round', command)
  assert.equal(end.status, 200)
  const after: State = await end.json()
  const [played, pending, postponed, skipped] = before.tournaments[0].rounds[0].matches
  const cancelled = (m: Match) => ({ ...m, skipped: true, cancelled: true })
  const [closed, later] = after.tournaments[0].rounds
  assert.equal(closed.ended, 'admin')
  assert.deepEqual(closed.matches, [played, cancelled(pending), cancelled(postponed), skipped])
  assert.deepEqual(later, before.tournaments[0].rounds[1])
  assert.deepEqual(queued(after.tournaments[0]).map(m => m.id), ['later'])
  assert.equal((await admin.patch(pending, [5, 0])).status, 409)
  assert.deepEqual(await admin.get(), after)

  assert.equal((await admin.patch(played, [5, 2])).status, 200)
  const corrected = (await admin.get()).tournaments[0].rounds[0].matches[0]
  assert.deepEqual(corrected.score, [5, 2])
  assert.equal((await admin.patch(corrected, null, { roundEnded: true })).status, 200)
  const removed = (await admin.get()).tournaments[0].rounds[0].matches[0]
  assert.deepEqual(removed, { ...played, score: null, skipped: true, scoreRemoved: true })
  const player = await admin.connect('a')
  assert.equal((await player.patch(removed, [0, 5])).status, 403)
  assert.equal((await admin.patch({ ...played, score: null }, [0, 5])).status, 409)
  assert.ok((await admin.patch(removed, [0, 5])).ok)
  const restored = (await admin.get()).tournaments[0]
  assert.deepEqual(restored.rounds, after.tournaments[0].rounds)

  const late = { lateEntry: true, roundEnded: true }
  const cancelledMatch = closed.matches[1]
  assert.equal((await admin.patch(cancelledMatch, [5, 2])).status, 409)
  assert.equal((await admin.patch(pending, [5, 2], late)).status, 409)
  assert.equal((await admin.patch({ ...pending, skipped: true }, [5, 2], late)).status, 409)
  assert.equal((await admin.patch(cancelledMatch, [5, 2], { ...late, roundEnded: false })).status, 409)
  assert.equal((await player.patch(cancelledMatch, [5, 2], late)).status, 403)
  assert.ok((await admin.patch(cancelledMatch, [5, 2], late)).ok)
  const recorded = (await admin.get()).tournaments[0].rounds[0].matches[1]
  assert.deepEqual(recorded.score, [5, 2])
  assert.ok(!recorded.skipped && !recorded.cancelled)
})

function redrawState(state: State) {
  const cup = populate(state).tournaments[0]
  cup.paused = ['d']
  cup.queue = {
    ...queueDefaults, mode: 'rolling', format: 'mixed', window: 2,
    running: true, roundId: 'live', startedAt: Date.now() - 60_000,
  }
  cup.rounds.push({
    id: 'earlier', date: cup.date,
    matches: [{ id: 'prior', a: ['a'], b: ['c'], score: null }],
  }, {
    id: 'live', date: cup.date, sequential: true, rolling: true, format: 'mixed',
    matches: [
      { id: 'done', a: ['a'], b: ['d'], score: [5, 2], playedAt: Date.now() - 30_000 },
      { id: 'postponed', a: ['d'], b: ['a', 'b'], score: null },
      { id: 'first', a: ['a'], b: ['b'], score: null },
      { id: 'skipped', a: ['c'], b: ['b'], score: null, skipped: true },
      { id: 'second', a: ['a'], b: ['c'], score: null },
      { id: 'overflow', a: ['b'], b: ['c'], score: null },
    ],
  })
  return state
}

test('clearing a paused player’s result keeps it out of the queue under both pause policies', async t => {
  const admin = await open(t)
  for (const pause of ['skip', 'postpone'] as const) {
    const state = redrawState(await admin.get())
    const cup = state.tournaments[0]
    cup.queue = { ...cup.queue!, pause, running: false, pausedAt: Date.now() }
    const initial: State = await (await admin.put(state)).json()
    const before = initial.tournaments[0]
    const [played, unplayed] = before.rounds.at(-1)!.matches
    const player = await admin.connect('d')
    assert.ok((await admin.patch(played, null, { roundEnded: false })).ok)
    const cleared = (await admin.get()).tournaments[0]
    const removed = cleared.rounds.at(-1)!.matches[0]
    assert.deepEqual(removed, { ...played, score: null, skipped: true, scoreRemoved: true })
    assert.deepEqual(queued(cleared), queued(before))
    assert.equal((await player.patch(removed, [5, 2])).status, 403)
    assert.ok((await admin.patch(removed, [5, 2])).ok)
    assert.deepEqual((await admin.get()).tournaments[0], before)

    // The second pairing was skipped or postponed, never scored and cleared.
    const late = { lateEntry: true, roundEnded: false }
    assert.equal((await admin.patch(unplayed, [2, 5])).status, 400)
    assert.equal((await admin.patch(unplayed, [2, 5], { lateEntry: true })).status, 409)
    assert.equal((await player.patch(unplayed, [2, 5], late)).status, 403)
    assert.ok((await admin.patch(unplayed, [2, 5], late)).ok)
    const updated = (await admin.get()).tournaments[0]
    const entered = updated.rounds.at(-1)!.matches[1]
    assert.deepEqual(entered.score, [2, 5])
    assert.ok(!entered.skipped && !entered.cancelled && !entered.scoreRemoved)
    assert.deepEqual(updated.paused, before.paused)
    assert.deepEqual(updated.queue, before.queue)
    assert.deepEqual(queued(updated), queued(before))
  }
})

test('a late score closes the timed round before any session poll and never records the result', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const admin = await open(t)
  const state = redrawState(await admin.get())
  state.tournaments[0].queue!.minutes = 2
  const before: State = await (await admin.put(state)).json()
  const live = before.tournaments[0].rounds.at(-1)!
  const game = queued(before.tournaments[0])[0]
  now += 60_001 // The fixture starts one minute into the two-minute round.
  assert.equal((await admin.patch(game, [5, 1])).status, 409)
  const version = await admin.request('version', 'GET')
  assert.deepEqual(await version.json(), { version: before.version + 1 })
  const after = await admin.get()
  const cup = after.tournaments[0]
  assert.equal(cup.queue?.running, false)
  assert.deepEqual(cup.rounds.slice(0, -1), before.tournaments[0].rounds.slice(0, -1))
  const ended = cup.rounds.at(-1)!
  assert.equal(ended.ended, 'time')
  assert.deepEqual(ended.matches, live.matches.map(m =>
    m.score || m.skipped ? m : { ...m, skipped: true, cancelled: true }))
  assert.equal((await admin.patch(game, [5, 1])).status, 409)
  assert.deepEqual(await admin.get(), after)
})

test('the first state read after a deadline closes the round and invalidates drafts from other devices', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const admin = await open(t)
  const state = redrawState(await admin.get())
  state.tournaments[0].queue!.minutes = 2
  const live: State = await (await admin.put(state)).json()
  now += 60_000
  const closed = await device(admin.base).get()
  const round = closed.tournaments[0].rounds.at(-1)!
  assert.equal(round.ended, 'time')
  assert.equal(round.matches.filter(m => m.cancelled).length, 4)
  assert.equal(closed.version, live.version + 1)
  assert.equal((await admin.put(live)).status,409)
  const invalid = structuredClone(closed)
  const game = invalid.tournaments[0].rounds.at(-1)!.matches[1]
  delete game.skipped
  assert.equal((await admin.put(invalid)).status,400)
  delete game.cancelled
  assert.equal((await admin.put(invalid)).status,400)
  assert.deepEqual(await admin.get(),closed)
})

function assertRedraw(before: State, after: State, replaced: string[]) {
  const expected = structuredClone(before)
  expected.version++
  const ids = new Set(before.tournaments[0].rounds.flatMap(r => r.matches.map(m => m.id)))
  const matches = expected.tournaments[0].rounds.at(-1)!.matches
  for (const id of replaced) {
    const index = matches.findIndex(m => m.id === id)
    const next = after.tournaments[0].rounds.at(-1)!.matches[index]
    assert.ok(next.id && !ids.has(next.id), 'Fresh pairing ID for ' + id)
    ids.add(next.id)
    assert.equal(next.score, null)
    assert.ok(!next.skipped && !next.playedAt)
    assert.deepEqual([...next.a, ...next.b].sort(), ['a', 'b', 'c'])
    matches[index] = next
  }
  // The round, its clock, the other games and their positions must all survive.
  assert.deepEqual(after, expected)
}

test('redraw is admin-only, refreshes the hidden backlog and rejects stale commands and scores', async t => {
  const admin = await open(t)
  const before: State = await (await admin.put(redrawState(await admin.get()))).json()
  const command = { action: 'redraw', tournamentId: 'cup', version: before.version }
  const guest = device(admin.base)
  const member = await admin.connect('a')
  const visible = queued(before.tournaments[0])
  assert.deepEqual(visible.map(m => m.id), ['first', 'second'])
  assert.equal((await guest.post('round', command)).status, 403)
  assert.equal((await member.post('round', command)).status, 403)
  assert.equal((await admin.post('round', { ...command, keepFirst: 'false' })).status, 400)
  assert.equal((await admin.post('round', { ...command, includePostponed: 1 })).status, 400)
  assert.deepEqual(await admin.get(), before)

  const response = await admin.post('round', command)
  assert.equal(response.status, 200)
  const after: State = await response.json()
  assertRedraw(before, after, ['first', 'second', 'overflow'])
  assert.equal((await admin.post('round', command)).status, 409)
  assert.equal((await member.patch(visible[0], [5, 1])).status, 409)
  assert.deepEqual(await admin.get(), after)
})

test('redraw while paused keeps the first playable game and can include postponed pairings', async t => {
  const admin = await open(t)
  const running: State = await (await admin.put(redrawState(await admin.get()))).json()
  const paused: State = await (await admin.post('round', {
    action: 'pause', tournamentId: 'cup', version: running.version,
  })).json()
  assert.ok(paused.tournaments[0].queue?.pausedAt)
  const response = await admin.post('round', {
    action: 'redraw', tournamentId: 'cup', version: paused.version, keepFirst: true,
  })
  assert.equal(response.status, 200)
  const kept: State = await response.json()
  assertRedraw(paused, kept, ['second', 'overflow'])
  assert.equal(queued(kept.tournaments[0])[0].id, 'first')

  const all = await admin.post('round', {
    action: 'redraw', tournamentId: 'cup', version: kept.version, includePostponed: true,
  })
  assert.equal(all.status, 200)
  const after: State = await all.json()
  const eligible = kept.tournaments[0].rounds.at(-1)!.matches.filter(m => !m.score && !m.skipped)
  assertRedraw(kept, after, eligible.map(m => m.id))
  assert.deepEqual(await admin.get(), after)
})

test('redraw can keep the first playable game and include postponed games in a long rolling round', async t => {
  const admin = await open(t)
  const state = redrawState(await admin.get())
  const matches = state.tournaments[0].rounds.at(-1)!.matches
  for (let i = 0; i < 100; i++) {
    matches.push({ id: 'later-' + i, a: ['c'], b: ['a'], score: null })
  }
  const setup = await admin.put(state)
  assert.equal(setup.status, 200)
  const before: State = await setup.json()
  const response = await admin.post('round', {
    action: 'redraw', tournamentId: 'cup', version: before.version, keepFirst: true, includePostponed: true,
  })
  assert.equal(response.status, 200)
  const after: State = await response.json()
  const replaced = matches.filter(m => !m.score && !m.skipped && m.id !== 'first')
  assertRedraw(before, after, replaced.map(m => m.id))
  assert.deepEqual(await admin.get(), after)
})

test('redraw refuses inactive queues, no eligible games and too few players without saving', async t => {
  const admin = await open(t)
  for (const scenario of ['manual', 'stopped', 'finished', 'expired', 'game cap', 'nothing to replace', 'too few players']) {
    const state = redrawState(await admin.get())
    const cup = state.tournaments[0]
    const live = cup.rounds.at(-1)!
    if (scenario === 'expired') {
      cup.queue!.startedAt = Date.now() - 120_000
      cup.queue!.minutes = 1
    } else if (scenario === 'game cap') {
      cup.queue!.limit = 2
    } else if (scenario === 'too few players') {
      // Only a, b and c are active. Existing singles cannot be redrawn as doubles.
      live.format = cup.queue!.format = 'double'
    } else if (scenario === 'nothing to replace') {
      cup.queue!.running = false
      cup.queue!.pausedAt = Date.now()
      live.matches = live.matches.filter(m => !['second', 'overflow'].includes(m.id))
    } else {
      cup.queue = { ...queueDefaults, mode: scenario === 'manual' ? 'manual' : 'rolling' }
      if (scenario === 'finished') {
        cup.finished = true
        for (const m of cup.rounds.flatMap(r => r.matches)) if (!m.score) m.skipped = true
      }
    }
    const setup = await admin.put(state)
    assert.equal(setup.status, 200, scenario)
    const before: State = await setup.json()
    const rejected = await admin.post('round', {
      action: 'redraw', tournamentId: 'cup', version: before.version, keepFirst: true,
    })
    assert.equal(rejected.status, 409, scenario)
    assert.deepEqual(await admin.get(), before, scenario)
  }
})

test('a rolling round can pass 100 games, restore from SQLite, and convert without splitting', async t=>{
  const dir = await mkdtemp('.kicker-rolling-test-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const database = join(dir,'cup.sqlite')
  const admin = await open(t,{database})
  const state = populate(await admin.get())
  const cup = state.tournaments[0]
  const game = cup.rounds[0].matches[0]
  const round = cup.rounds[0]
  round.rolling = true
  round.sequential = true
  round.matches = Array.from({length:99},(_,i)=>({...game,id:'g-'+i}))
  cup.queue = {...queueDefaults,mode:'rolling',window:2,roundId:round.id,startedAt:Date.now(),running:true}
  assert.equal((await admin.put(state)).status,200)
  const scheduled = await admin.get()
  const after = scheduled.tournaments[0].rounds[0]
  assert.equal(after.matches.length,101)
  assert.equal((await admin.post('round',{action:'pause',version:scheduled.version,tournamentId:cup.id})).status,200)
  await admin.close()
  const restored = await open(t,{database})
  const paused = await restored.get()
  const settings = paused.tournaments[0].queue!
  assert.ok(settings.pausedAt)
  assert.equal(settings.roundId,round.id)
  assert.equal(settings.running,false)
  assert.equal((await restored.post('round',{action:'resume',version:paused.version,tournamentId:cup.id})).status,200)
  const live = await restored.get()
  assert.equal(live.tournaments[0].queue?.running,true)
  live.tournaments[0].queue!.mode='manual'
  assert.equal((await restored.put(live)).status,200)
  const converted = (await restored.get()).tournaments[0]
  assert.equal(converted.queue?.running,false)
  assert.equal(converted.queue?.roundId,undefined)
  assert.deepEqual(converted.rounds,[after])
  await restored.close()
})

test('a concurrent score invalidates a pending redraw confirmation without undoing that score', async t=>{
  const admin = await open(t)
  const before: State = await (await admin.put(redrawState(await admin.get()))).json()
  const member = await admin.connect('a')
  const [first] = queued(before.tournaments[0])
  const result = await member.patch(first,[3,5])
  assert.equal(result.status,200)
  const saved:State = await result.json()
  assert.equal((await admin.post('round',{action:'redraw',tournamentId:'cup',version:before.version})).status,409)
  assert.deepEqual(await admin.get(),saved)
})
