import assert from 'node:assert/strict'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { classicWinner, groupTable, nextFixtures } from '../src/classic.ts'
import { queueDefaults, queued } from '../src/schedule.ts'
import { defaults } from '../src/seed.ts'
import type { Classic, Match, State, Tournament } from '../src/types.ts'

async function open(t: TestContext) {
  const adminKey = 'classic-http-test'
  const server = createServer({ database: ':memory:', demo: false, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  function device() {
    let cookie = ''
    async function request(path: string, method: string, body?: unknown, expected = 200) {
      const response = await fetch(base + path, {
        method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
      const result = await response.json()
      assert.equal(response.status, expected, method + ' ' + path + ' ' + (result.error ?? ''))
      return result
    }
    return {
      get: (): Promise<State> => request('state', 'GET'),
      save: (state: State, expected?: number): Promise<State> => request('state', 'PUT', state, expected),
      session: () => request('session', 'GET'),
      post: (path: string, body: unknown, expected?: number) => request(path, 'POST', body, expected),
      score: (match: Match, score: Match['score'], expected?: number, tournamentFinished?: boolean): Promise<State> =>
        request('score', 'PATCH', { tournamentId: 'cup', match, score, tournamentFinished }, expected),
    }
  }
  const admin = device()
  await admin.post('auth/admin', { key: adminKey })
  async function connect(playerId: string) {
    const player = device()
    const { token } = await admin.post('auth/link', { playerId })
    await player.post('auth/redeem', { token })
    return player
  }
  return { admin, connect, device }
}

function fixture(version: number, players: string[], classic: Classic): State {
  return {
    version, settings: defaults, players: players.map(id => ({ id, name: id, image: '' })),
    tournaments: [{
      id: 'cup', name: 'Gruppenturnier', kind: 'day', date: '2026-03-19', finished: false,
      registration: !classic.groups, players, classic, rounds: [],
    }],
  }
}

function advance(cup: Tournament, scored = false) {
  const index = cup.rounds.length
  const fixtures = nextFixtures(cup)
  assert.ok(fixtures.length)
  cup.rounds.push({
    id: 'stage-' + index, date: cup.date, sequential: index === 0,
    matches: fixtures.map(({ a, b }, i) => ({ id: 'm-' + index + '-' + i, a, b, score: scored ? [5, 2] : null })),
  })
}

test('deleted group fixtures are unscored and only the remaining games are needed to seed a protected bracket', async t=>{
  const {admin,connect}=await open(t)
  const groups=[[['a'],['b'],['c']],[['d'],['e'],['f']]]
  const initial=fixture((await admin.get()).version,groups.flat(2),{format:'single',groupCount:2,qualifiers:2,groups})
  const cup=initial.tournaments[0]
  advance(cup)
  const matches=cup.rounds[0].matches
  matches[1].score=[5,2]
  let state=await admin.save(initial)
  const player=await connect('f')
  const payload=(matchId:string)=>({tournamentId:cup.id,matchId,version:state.version})
  for (const i of [3,0,4]) state=await player.post('game/delete',payload(matches[i].id))
  const changed=state.tournaments[0]
  assert.deepEqual(changed.rounds[0].matches,[matches[1],matches[2],matches[5]])
  assert.deepEqual(changed.rounds[0].omittedGroupGames,[0,3,4])
  for (const i of [0,1]) assert.deepEqual(groupTable(changed,i),groupTable(cup,i))
  assert.deepEqual(nextFixtures(changed),[])
  for (const invalid of [[0,0,3],[0,3,6],[1,3,4],[0,3],['0',3,4],null]) {
    const copy=structuredClone(state)
    Object.assign(copy.tournaments[0].rounds[0],{omittedGroupGames:invalid})
    await admin.save(copy,400)
  }
  for (const m of changed.rounds[0].matches) m.score ??= [5,3]
  advance(changed)
  state=await admin.save(state)
  for(const match of changed.rounds[1].matches){
    for (const who of [admin,player]) await who.post('game/delete',payload(match.id),409)
    state=await admin.score(match,[5,0])
  }
  advance(state.tournaments[0])
  state=await admin.save(state)
  const final=state.tournaments[0].rounds[2].matches[0]
  for (const who of [admin,player]) await who.post('game/delete',payload(final.id),409)
  assert.deepEqual(await admin.get(),state)
  state=await admin.score(final,[3,5])
  assert.deepEqual(classicWinner(state.tournaments[0]),final.b)
})

test('deleting the only group game uses the regular draw-order tiebreak and still allows a final',async t=>{
  const {admin}=await open(t)
  const initial=fixture((await admin.get()).version,['a','b'],{format:'single',groupCount:1,qualifiers:2,groups:[[['a'],['b']]]})
  advance(initial.tournaments[0])
  const {version}=await admin.save(initial)
  const saved:State=await admin.post('game/delete',{tournamentId:'cup',matchId:'m-0-0',version})
  const cup=saved.tournaments[0]
  assert.deepEqual(cup.rounds[0].matches,[])
  assert.deepEqual(groupTable(cup,0).map(row=>row.points),[0,0])
  assert.deepEqual(nextFixtures(cup),[{a:['a'],b:['b']}])
  advance(cup)
  await admin.save(saved)
})

test('classic registration locks at the draw and admins can correct groups without changing the final', async t => {
  const { admin, connect, device } = await open(t)
  const guest = device(), newcomer = device()
  const setup = fixture((await admin.get()).version, ['a', 'b', 'c', 'reserve'], { format: 'single', groupCount: 2, qualifiers: 1 })
  setup.tournaments[0].players = ['a', 'b']
  await admin.save(setup)
  const player = await connect('c')
  const tournamentId = 'cup'
  const form = { tournamentId, name: 'Dana', image: '', nickname: '' }
  await player.post('player/join', { tournamentId })
  await newcomer.post('player/register', form)
  const id = (await newcomer.session()).session.playerId
  const ready = await admin.get()
  const cup = ready.tournaments[0]
  cup.registration = false
  cup.classic!.groups = [[['a'], ['b']], [['c'], [id]]]
  advance(cup)
  const started = await admin.save(ready)
  await guest.post('player/register', { ...form, name: 'Erik' }, 403)
  await (await connect('reserve')).post('player/join', { tournamentId }, 403)
  await admin.post('round', { tournamentId, action: 'end', roundId: 'stage-0', version: started.version }, 409)
  assert.equal((await admin.session()).version, started.version)
  const games = queued(cup)
  const own = games.find(m => [...m.a, ...m.b].includes('c'))!
  const other = games.find(m => m !== own)!
  await guest.score(own, [5, 1], 403)
  await player.score(other, [5, 1], 403)
  await player.post('player/pause', { tournamentId, pause: true })
  assert.deepEqual(queued((await admin.get()).tournaments[0]), [other])
  await admin.score(own, [5, 1], 400)
  await player.post('player/pause', { tournamentId, pause: false })
  assert.deepEqual(queued((await admin.get()).tournaments[0]), games)
  await player.score(own, [5, 1])
  await admin.score(own, [3, 5], 409)
  const scored = await admin.score(other, [5, 2])
  const completed = scored.tournaments[0].rounds[0].matches.find(m => m.id === own.id)!
  await player.score(completed, [5, 3], 403)
  const corrected = await admin.score(completed, [5, 4])
  corrected.tournaments[0].finished = true
  await admin.save(corrected, 400)
  corrected.tournaments[0].finished = false
  advance(corrected.tournaments[0])
  await player.save(corrected, 403)
  const knockout = await admin.save(corrected)
  const [groups, final] = knockout.tournaments[0].rounds
  await admin.score(groups.matches[0], null, 409)
  await player.score(completed, [5, 0], 409)
  await admin.score(groups.matches[0], [1, 5], 400)
  assert.deepEqual(await admin.get(), knockout)
  const updated = await admin.score(groups.matches[0], [5, 3])
  assert.deepEqual(updated.tournaments[0].rounds[0].matches[0], { ...groups.matches[0], score: [5, 3] })
  assert.deepEqual(updated.tournaments[0].rounds[1], final)
  await admin.score(groups.matches[0], [5, 1], 409)
  const result = await admin.score(final.matches[0], [1, 5])
  assert.equal(result.tournaments[0].finished, false)
  result.tournaments[0].finished = true
  const finished = await admin.save(result)
  await admin.score(finished.tournaments[0].rounds[1].matches[0], null, 409)
  assert.deepEqual(await admin.get(), finished)
})

test('finished classic corrections preserve later scores and only removing the final reopens play', async t => {
  const { admin } = await open(t)
  const groups = [[['a'], ['b'], ['c']], [['d'], ['e'], ['f']]]
  const state = fixture((await admin.get()).version, groups.flat(2), { format: 'single', groupCount: 2, qualifiers: 2, groups })
  const cup = state.tournaments[0]
  for (let i = 0; i < 3; i++) advance(cup, true)
  cup.finished = true
  const finished = await admin.save(state)
  const [group, semis, final] = finished.tournaments[0].rounds

  // All three entrants are tied. A one-goal correction changes the seeding
  // even though the same side still wins the group game.
  await admin.score(group.matches[0], [5, 1], 400, true)
  await admin.score(semis.matches[0], [1, 5], 400, true)
  await admin.score(semis.matches[0], null, 409, true)
  await admin.score(semis.matches[0], [5, 4], 409)
  assert.deepEqual(await admin.get(), finished)

  const corrected = await admin.score(semis.matches[0], [5, 4], 200, true)
  assert.equal(corrected.tournaments[0].finished, true)
  assert.deepEqual(corrected.tournaments[0].rounds, [
    group, { ...semis, matches: [{ ...semis.matches[0], score: [5, 4] }, semis.matches[1]] }, final,
  ])
  const changed = await admin.score(final.matches[0], [1, 5], 200, true)
  assert.equal(changed.tournaments[0].finished, true)
  const changedFinal = changed.tournaments[0].rounds[2].matches[0]
  assert.deepEqual(changedFinal.score, [1, 5])
  await admin.score(final.matches[0], null, 409, true)
  assert.deepEqual(await admin.get(), changed)

  const reopened = await admin.score(changedFinal, null, 200, true)
  const active = reopened.tournaments[0]
  assert.equal(active.finished, false)
  assert.deepEqual(active.rounds.slice(0, 2), corrected.tournaments[0].rounds.slice(0, 2))
  const pending = active.rounds[2].matches[0]
  assert.deepEqual(queued(active), [{ ...changedFinal, score: null }])
  await admin.score(pending, [5, 3], 409, true)
  assert.deepEqual(await admin.get(), reopened)
})

test('classic backup validation rejects corrupt rosters, altered fixtures and invalid progression', async t => {
  const { admin } = await open(t)
  const groups = [[['a', 'b'], ['c'], ['d']], [['e'], ['f', 'g'], ['h']]]
  const initial = fixture((await admin.get()).version, groups.flat(2), { format: 'mixed', groupCount: 2, qualifiers: 2, groups })
  const cup = initial.tournaments[0]
  for (let i = 0; i < 3; i++) advance(cup, true)
  cup.finished = true
  const saved = await admin.save(initial)
  const invalid: ((t: Tournament, c: Classic) => void)[] = [
    t => { t.registration = true },
    t => { t.queue = queueDefaults },
    t => { t.players.pop() },
    (_, c) => { c.groups = undefined },
    (_, c) => { c.groupCount = 1 },
    (_, c) => { c.qualifiers = 4 },
    (_, c) => { c.groups![0][0][1] = 'a' },
    (_, c) => { c.groups![0][0][1] = 'unknown' },
    (_, c) => { c.groups![0][0].pop() },
    (_, c) => { c.format = 'single' },
    (_, c) => { c.format = 'double' },
    t => { t.rounds[0].rolling = true },
    t => { t.rounds[0].ended = 'admin' },
    t => { t.rounds[0].matches.reverse() },
    t => { t.rounds[0].matches.pop() },
    t => { t.rounds[1].sequential = true },
    t => { t.rounds[1].matches[0].score = [2, 5] },
    t => { t.finished = false; t.rounds[0].matches[0].score = null },
    t => { Object.assign(t.rounds[0].matches[0], { score: null, skipped: true }) },
    t => { t.rounds.pop() },
    t => { t.rounds.push({ id: 'extra', date: t.date, matches: [{ ...t.rounds[2].matches[0], id: 'extra-game' }] }) },
  ]
  for (const mutate of invalid) {
    const copy = structuredClone(saved)
    const current = copy.tournaments[0]
    mutate(current, current.classic!)
    await admin.save(copy, 400)
  }
  assert.deepEqual(await admin.get(), saved)
})

test('with three qualifiers the single opening playoff game is not yet a final', async t => {
  const { admin } = await open(t)
  const groups = [[['a'], ['b'], ['c']], [['d'], ['e']], [['f'], ['g']]]
  const state = fixture((await admin.get()).version, groups.flat(2), { format: 'single', groupCount: 3, qualifiers: 1, groups })
  const cup = state.tournaments[0]
  advance(cup, true)
  advance(cup, true)
  assert.equal(cup.rounds[1].matches.length, 1)
  cup.finished = true
  await admin.save(state, 400)
  cup.finished = false
  advance(cup, true)
  cup.finished = true
  const finished = await admin.save(state)
  // The Group A winner advances on a bye. Changing that winner leaves the
  // semifinal untouched but would replace a side in the scored final.
  await admin.score(cup.rounds[0].matches[0], [5, 1], 400, true)
  assert.deepEqual(await admin.get(), finished)
})

test('classic settings and group size limits allow large draws and homogeneous mixed formats', async t => {
  const { admin } = await open(t)
  const { version } = await admin.get()
  for (const [groupCount, qualifiers] of [[0, 2], [17, 1], [1, 1], [2, 9], [9, 8], [2.5, 2]]) {
    await admin.save(fixture(version, [], { format: 'single', groupCount, qualifiers }), 400)
  }
  const singles = Array.from({ length: 92 }, (_, i) => ['p' + i])
  const large = fixture(version, singles.flat(), { format: 'single', groupCount: 1, qualifiers: 2, groups: [singles] })
  const cup = large.tournaments[0]
  cup.rounds.push({ id: 'fake', date: cup.date, sequential: true, matches: [{ id: 'm', a: ['p0'], b: ['p1'], score: null }] })
  await admin.save(large, 400)
  const uneven = [singles.slice(0, 2), singles.slice(2, 6)]
  const unbalanced = fixture(version, uneven.flat(2), { format: 'single', groupCount: 2, qualifiers: 1, groups: uneven })
  advance(unbalanced.tournaments[0])
  await admin.save(unbalanced, 400)

  const doubles = [['a', 'b'], ['c', 'd']]
  for (const [format, group] of [['single', singles.slice(0, 16)], ['double', doubles],
    ['mixed', doubles], ['mixed', singles.slice(0, 3)]] as const) {
    const state = fixture((await admin.get()).version, group.flat(), { format, groupCount: 1, qualifiers: 2, groups: [group] })
    advance(state.tournaments[0])
    const accepted = await admin.save(state)
    assert.equal(accepted.tournaments[0].rounds[0].matches.length, group.length * (group.length - 1) / 2)
  }
})
