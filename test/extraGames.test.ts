import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { classicWinner, groupTable, nextFixtures, playoffRounds } from '../src/classic.ts'
import { playerStats } from '../src/playerStats.ts'
import { defendingSide, queued, queueDefaults } from '../src/schedule.ts'
import type { Match, State, Tournament } from '../src/types.ts'

const tournamentId = 'cup'
const date = '2026-03-19'
const game = (id: string, a: string, b: string, score: Match['score'] = null): Match =>
  ({ id, a: [...a], b: [...b], score })
const order = (state: State) => queued(state.tournaments[0]).map(m => m.id)

async function setup(t: TestContext, options: Partial<Tournament> = {}) {
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, adminKey })
  t.after(() => { server.close() })
  function device() {
    let cookie = ''
    return async (path: string, method = 'GET', body?: unknown, expected = 200) => {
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
      assert.equal(res.statusCode, expected, method + ' ' + path + ' ' + reply)
      cookie = String(res.getHeader('Set-Cookie') || '').split(';')[0] || cookie
      return JSON.parse(reply)
    }
  }
  const admin = device()
  await admin('auth/admin', 'POST', { key: adminKey })
  const get = (): Promise<State> => admin('state')
  const put = (state: State, expected?: number): Promise<State> => admin('state', 'PUT', state, expected)
  const insert = ({ version }: State, a: string, b: string, expected?: number): Promise<State> =>
    admin('extra-game', 'POST', { tournamentId, version, a: [...a], b: [...b] }, expected)
  const score = (match: Match, score: Match['score'], liveRevision?: number): Promise<State> =>
    admin('score', 'PATCH', { tournamentId, match, score, liveRevision })
  const round = ({ version }: State, action: string): Promise<State> =>
    admin('round', 'POST', { tournamentId, version, action })
  const member = async (playerId: string) => {
    const user = device()
    const { token } = await admin('auth/link', 'POST', { playerId })
    await user('auth/redeem', 'POST', { token })
    return user
  }
  const initial = await get()
  initial.players = [...'abcde'].map(id => ({ id, name: id, image: '' }))
  initial.tournaments = [{
    id: tournamentId, name: 'Wintercup', date, players: [...'abcd'], kind: 'day', finished: false,
    rounds: [{ id: 'r', date, matches: [game('first','a','b'), game('second','c','d')] }],
    ...options,
  }]
  return { admin, guest: device(), member, get, put, insert, score, round, state: await put(initial) }
}

test('by default only admins can insert valid active teams into an open tournament with a current version', async t => {
  const { admin, guest, member, get, put, insert, state } = await setup(t, { paused: ['d'] })
  const payload = { tournamentId, version: state.version, a: ['a'], b: ['b'] }
  await guest('extra-game', 'POST', payload, 403)
  await (await member('a'))('extra-game', 'POST', payload, 403)
  for (const [a,b] of [['','a'], ['a',''], ['aa','b'], ['ab','bc'], ['a','bcd'], ['abc','b'],
    ['a','e'], ['a','x'], ['a','d']]) await insert(state, a, b, 400)
  for (const a of [null, 'a', {}, [false]]) await admin('extra-game', 'POST', { ...payload, a }, 400)
  assert.deepEqual(await get(), state)
  const saved = await insert(state, 'a', 'b')
  await insert(state, 'a', 'b', 409)
  assert.deepEqual(await get(), saved)
  const ended = await put({ ...saved, tournaments: [{
    ...state.tournaments[0], finished:true, rounds:[{ id:'r', date, matches:[game('first','a','b',[5,3])] }],
  }] })
  await insert(ended, 'a', 'b', 409)
  assert.deepEqual(await get(), ended)
})

test('player insertion is opt-in per tournament and can be revoked without deleting games', async t => {
  const { admin, guest, member, get, put, insert, state } = await setup(t)
  const player = await member('a')
  const outsider = await member('e')
  const request = { tournamentId, a:['a'], b:['b','c'] }
  const cup = state.tournaments[0]
  for (const playerExtraGames of ['true', 1, null]) {
    await admin('state','PUT',{ ...state, tournaments:[{ ...cup, playerExtraGames }] },400)
  }
  assert.deepEqual(await get(),state)
  const enabled = await put({ ...state, tournaments:[
    { ...cup, playerExtraGames:true },
    { ...cup, id:'other', rounds:[], classic:{format:'single',groupCount:1,qualifiers:2} },
  ] })
  const payload = { ...request, version:enabled.version }
  await guest('extra-game','POST',payload,403)
  await outsider('extra-game','POST',{ ...payload, playerId:'a' },403)
  await player('extra-game','POST',{ ...payload, tournamentId:'other', playerExtraGames:true },403)
  await player('extra-game','POST',{ ...payload, version:state.version },409)
  assert.deepEqual(await get(),enabled)
  const saved: State = await player('extra-game','POST',payload)
  assert.deepEqual(order(saved),[saved.tournaments[0].extraGames![0].id,'first','second'])
  assert.deepEqual(saved.tournaments[0].rounds,cup.rounds)
  saved.tournaments[0].playerExtraGames = false
  const disabled = await put(saved)
  await player('extra-game','POST',{ ...request, version:disabled.version },403)
  assert.deepEqual(await get(),disabled)
  const adminGame = await insert(disabled,'b','c')
  assert.deepEqual(order(adminGame).slice(1),order(saved))
})

test('a participant on break can schedule active players without receiving score or round permissions', async t => {
  const { member, state, round } = await setup(t, { playerExtraGames:true, paused:['d'], rounds:[],
    queue:{ ...queueDefaults, mode:'rolling', format:'single', window:2, limit:2 } })
  const started = await round(state,'start')
  const player = await member('d')
  const payload = { tournamentId, version:started.version, a:['a','b'], b:['c'] }
  await player('extra-game','POST',{ ...payload, b:['d'] },400)
  const saved: State = await player('extra-game','POST',payload)
  const [match] = queued(saved.tournaments[0])
  assert.deepEqual([match.a,match.b],[payload.a,payload.b])
  assert.deepEqual(order(saved),[match.id,...order(started)])
  assert.deepEqual(saved.tournaments[0].queue,started.tournaments[0].queue)
  await player('round','POST',{ tournamentId, version:saved.version, action:'end' },403)
  const result = { tournamentId, match, score:[5,2] }
  await player('score','PATCH',result,403)
  const played: State = await (await member('c'))('score','PATCH',result)
  assert.deepEqual(played.tournaments[0].rounds,started.tournaments[0].rounds)
  assert.deepEqual(order(played),order(started))
})

test('all formats can be stacked ahead of a round without changing its IDs, teams or results', async t => {
  const matches = [game('past','a','c',[2,5]), game('first','a','b'), game('second','c','d')]
  const { get, insert, score, state } = await setup(t, { rounds:[{ id:'batch', date, sequential:true, matches }] })
  const expected = ['first','second']
  let saved = state
  for (const [a,b] of [['a','b'],['b','ac'],['bc','a'],['ab','cd']]) {
    saved = await insert(saved, a, b)
    const cup = saved.tournaments[0]
    const added = cup.extraGames!.at(-1)!
    assert.equal(added.extra, true)
    assert.equal(added.date, date)
    assert.deepEqual([added.a, added.b, added.score], [[...a],[...b],null])
    assert.ok(!expected.includes(added.id))
    expected.unshift(added.id)
    assert.deepEqual(order(saved), expected)
    assert.deepEqual(cup.rounds, state.tournaments[0].rounds)
  }
  while (expected.length > 2) {
    const [next] = queued(saved.tournaments[0])
    saved = await score(next, [5,2])
    expected.shift()
    assert.deepEqual(order(saved), expected)
  }
  assert.deepEqual((await get()).tournaments[0].rounds, state.tournaments[0].rounds)
})

test('manual games work before the draw, count for players and can be corrected or removed', async t => {
  const { admin, member, insert, score, state } = await setup(t, { rounds: [],
    classic:{ format:'single', groupCount:1, qualifiers:2 }, registration:true })
  const saved = await insert(state,'a','bc')
  assert.deepEqual(saved.tournaments[0].rounds, [])
  const [match] = queued(saved.tournaments[0])
  const result = { tournamentId, match, score:[5,3] }
  await (await member('d'))('score', 'PATCH', result, 403)
  const played: State = await (await member('b'))('score', 'PATCH', result)
  assert.deepEqual(order(played), [])
  assert.equal(playerStats(played,'a').row.wins, 1)
  assert.equal(playerStats(played,'b',tournamentId).double.played, 1)
  assert.equal(playerStats(played,'c',tournamentId).row.losses, 1)
  await admin('reactions/cup', 'POST', { kind:'match', id:match.id, emoji:'👍' })
  const corrected = await score(played.tournaments[0].extraGames![0], [1,5])
  assert.equal(playerStats(corrected,'b').row.wins, 1)
  const [stats] = (await admin('tournament-stats/cup')).items
  assert.deepEqual([stats.games, stats.goals, stats.reactions], [1,6,1])
  const cleared = await score(corrected.tournaments[0].extraGames![0], null)
  assert.equal(playerStats(cleared,'b').row.played, 0)
  assert.deepEqual(cleared.tournaments[0].rounds, [])
})

test('a live game keeps its goal counter and the inserted game follows it immediately', async t => {
  const { admin, insert, score, state } = await setup(t)
  const current = queued(state.tournaments[0])[0]
  let live = await admin('live/cup')
  const goal = (action: string) => admin('live/cup','POST',{ matchId:live.matchId, revision:live.revision, action })
  live = await goal('a')
  const saved = await insert(state,'ab','cd')
  const extra = saved.tournaments[0].extraGames![0]
  assert.deepEqual(order(saved), ['first',extra.id,'second'])
  assert.deepEqual(await admin('live/cup'), live)
  for (const action of 'abaaa') live = await goal(action)
  const next = await score(current, [5,1], live.revision)
  assert.deepEqual(order(next), [extra.id,'second'])
  const counter = await admin('live/cup')
  assert.equal(counter.matchId, extra.id)
  assert.deepEqual(counter.goals, [])
  assert.deepEqual(order(await score(extra,[3,5])), ['second'])
})

test('postponement, resumption and closing the round apply to manual games as well', async t => {
  const { admin, member, insert, round, state } = await setup(t)
  const player = await member('b')
  const saved = await insert(state,'ab','c')
  const game = saved.tournaments[0].extraGames![0]
  assert.equal(game.roundId, 'r')
  const pause = (pause: boolean): Promise<State> => player('player/pause', 'POST', { tournamentId, pause })
  assert.deepEqual(order(await pause(true)), ['second'])
  const resumed = await pause(false)
  assert.deepEqual(order(resumed), [game.id,'first','second'])
  const ended = await round(resumed,'end')
  const cancelled = ended.tournaments[0].extraGames![0]
  assert.equal(cancelled.cancelled, true)
  assert.deepEqual(order(ended), [])
  const late = { tournamentId, match:cancelled, score:[1,5], roundEnded:true, lateEntry:true }
  await player('score','PATCH',late,403)
  const played: State = await admin('score','PATCH',late)
  assert.deepEqual(played.tournaments[0].extraGames![0].score, [1,5])
  assert.deepEqual(order(played), [])
})

test('admins can resume another player and restore only the games no longer postponed', async t => {
  const { admin, guest, member, get, insert, state } = await setup(t, {playerExtraGames:true})
  const a = await member('a'), b = await member('b')
  const saved = await insert(state,'ab','c')
  const pause = { tournamentId, pause:true }
  await b('player/pause','POST',pause)
  const paused: State = await a('player/pause','POST',pause)
  assert.deepEqual(order(paused),['second'])
  const resumeB = { tournamentId, playerId:'b' }
  await guest('player/resume','POST',resumeB,403)
  await a('player/resume','POST',resumeB,403)
  await admin('player/resume','POST',{tournamentId, playerId:'e'},400)
  assert.deepEqual(await get(),paused)
  const link = await admin('auth/admin-link','POST',{playerId:'a'})
  await a('auth/redeem-admin','POST',link)
  await a('auth/admin-mode','POST',{enabled:false})
  await a('player/resume','POST',resumeB,403)
  await a('auth/admin-mode','POST',{enabled:true})
  const partial: State = await a('player/resume','POST',resumeB)
  assert.deepEqual(partial.tournaments[0].paused,['a'])
  assert.deepEqual(order(partial),['second'])
  const restored: State = await admin('player/resume','POST',{ ...resumeB, playerId:'a' })
  assert.deepEqual(restored.tournaments[0].paused,[])
  assert.deepEqual(order(restored),order(saved))
})

test('admin reactivation never displaces a live replacement from a one-game rolling window', async t => {
  const { admin, state, member, round, score } = await setup(t,{rounds:[],
    queue:{...queueDefaults, mode:'rolling', format:'single', window:1, pause:'postpone'}})
  const started = await round(state,'start')
  const [first] = queued(started.tournaments[0])
  const playerId = first.a[0]
  const player = await member(playerId)
  const paused:State = await player('player/pause','POST',{tournamentId,pause:true})
  const [replacement] = queued(paused.tournaments[0])
  assert.notEqual(replacement.id,first.id)
  let live = await admin('live/cup')
  const goal = () => admin('live/cup','POST',{ matchId:replacement.id, revision:live.revision, action:'b' })
  live = await goal()
  const saved:State = await admin('player/resume','POST',{tournamentId,playerId})
  assert.deepEqual(saved.tournaments[0].paused,[])
  assert.deepEqual(saved.tournaments[0].rounds,paused.tournaments[0].rounds)
  assert.deepEqual(order(saved),[replacement.id])
  assert.deepEqual(await admin('live/cup'),live)
  for (let i=0;i<4;i++) live = await goal()
  const next = await score(replacement,[0,5],live.revision)
  assert.deepEqual(order(next),[first.id])
  assert.equal(next.tournaments[0].resumeAfter,undefined)
})

test('an admin ending a break cannot silently restore permanently skipped games', async t => {
  const { admin, member, insert, state } = await setup(t,{queue:{ ...queueDefaults, pause:'skip' }})
  await insert(state,'ab','c')
  await (await member('a'))('player/pause','POST',{ tournamentId, pause:true })
  const resumed: State = await admin('player/resume','POST',{ tournamentId, playerId:'a' })
  assert.deepEqual(resumed.tournaments[0].paused,[])
  assert.deepEqual(order(resumed),['second'])
  assert.equal(resumed.tournaments[0].rounds[0].matches[0].skipped,true)
  assert.equal(resumed.tournaments[0].extraGames![0].skipped,true)
})

test('backup import rejects malformed or duplicate extra games without overwriting the schedule', async t => {
  const { get, put, insert, state } = await setup(t)
  const saved = await insert(state,'a','b')
  for (const invalid of [{ id:'first' }, { date:'bad-date' }, { a:['b'] }, { score:[5,5] }, { extra:false }]) {
    const copy = structuredClone(saved)
    Object.assign(copy.tournaments[0].extraGames![0], invalid)
    await put(copy, 400)
  }
  assert.deepEqual(await get(), saved)
})

test('a full rolling window survives a manual game even when every remaining slot is reserved', async t => {
  const { insert, score, round, state } = await setup(t, { kind:'league', rounds:[],
    queue:{ ...queueDefaults, mode:'rolling', format:'single', window:2, limit:2 } })
  const started = await round(state,'start')
  const paused = await round(started,'pause')
  const saved = await insert(paused,'ab','cd')
  const extra = saved.tournaments[0].extraGames![0]
  assert.deepEqual(order(saved), [extra.id,...order(started)])
  assert.deepEqual(saved.tournaments[0].queue, paused.tournaments[0].queue)
  const played = await score(extra,[5,1])
  const resumed = await round(played,'resume')
  assert.deepEqual(resumed.tournaments[0].rounds, started.tournaments[0].rounds)
  const [one,two] = queued(resumed.tournaments[0])
  const first = await score(one,[5,4])
  assert.deepEqual(order(first), [two.id])
  assert.equal(first.tournaments[0].queue!.running, true)
  const last = await score(two,[2,5])
  assert.equal(last.tournaments[0].rounds[0].ended,'limit')
})

test('a game inserted behind the final live fixture is still next after the generator stops', async t => {
  const { admin, insert, score, round, state } = await setup(t, { rounds:[],
    queue:{ ...queueDefaults, mode:'rolling', format:'single', window:1, limit:1 } })
  const started = await round(state,'start')
  const [last] = queued(started.tournaments[0])
  let live = await admin('live/cup')
  for (const action of 'aaaaa') live = await admin('live/cup','POST',{matchId:last.id,revision:live.revision,action})
  const saved = await insert(started,'ab','cd')
  const extra = saved.tournaments[0].extraGames![0]
  assert.deepEqual(order(saved), [last.id,extra.id])
  const played = await score(last,[5,0],live.revision)
  assert.equal(played.tournaments[0].rounds[0].ended,'limit')
  assert.deepEqual(order(played), [extra.id])
  assert.deepEqual(order(await score(extra,[5,4])), [])
})

test('a manual result neither changes the defending player nor replaces the next king match', async t => {
  const { insert, score, round, state } = await setup(t, { rounds:[],
    queue:{ ...queueDefaults, mode:'rolling', king:true, format:'single', window:1 } })
  const started = await round(state, 'start')
  const crowned = await score(queued(started.tournaments[0])[0], [5,1])
  const defender = defendingSide(crowned.tournaments[0].rounds[0])
  assert.ok(defender)
  const saved = await insert(crowned,'ab','cd')
  const played = await score(queued(saved.tournaments[0])[0], [5,4])
  assert.deepEqual(defendingSide(played.tournaments[0].rounds[0]), defender)
  assert.deepEqual(played.tournaments[0].rounds, crowned.tournaments[0].rounds)
  assert.deepEqual(order(played), order(crowned))
})

test('an accepted challenge stays intact behind an inserted mixed game', async t => {
  const { insert, score, state } = await setup(t, {
    queue:{ ...queueDefaults, challenge:true, format:'single' },
    rounds:[{ id:'challenge', date, challenge:true, matches:[game('challenge-game','a','b')] }],
  })
  const saved = await insert(state,'a','bc')
  const [extra] = queued(saved.tournaments[0])
  assert.deepEqual(order(saved), [extra.id,'challenge-game'])
  const played = await score(extra,[5,2])
  assert.deepEqual(played.tournaments[0].rounds, state.tournaments[0].rounds)
  assert.deepEqual(order(played), ['challenge-game'])
})

test('group and playoff pairings, tables and champion are independent of extra results', async t => {
  const { put, insert, score, state } = await setup(t, { rounds:[], registration:false,
    classic:{ format:'single', groupCount:2, qualifiers:1 } })
  const cup = state.tournaments[0]
  cup.classic!.groups = [[['a'],['b']],[['c'],['d']]]
  const fixtures = nextFixtures(cup)
  cup.rounds.push({ id:'groups', date, sequential:true,
    matches:fixtures.map((s,i)=>({ ...s,id:'group-'+i,score:null })) })
  const drawn = await put(state)
  const added = await insert(drawn,'a','b')
  const result = await score(queued(added.tournaments[0])[0], [0,5])
  assert.deepEqual(groupTable(result.tournaments[0],0), groupTable(cup,0))
  assert.deepEqual(result.tournaments[0].rounds, cup.rounds)
  const groups = result.tournaments[0]
  for (const match of groups.rounds[0].matches) match.score = [5,1]
  const [final] = nextFixtures(groups)
  groups.rounds.push({ id:'playoffs', date, matches:[{ ...final, id:'final',score:null }] })
  const playoffs = await put(result)
  const manual = await insert(playoffs,'ab','cd')
  const played = await score(queued(manual.tournaments[0])[0], [5,0])
  assert.deepEqual(playoffRounds(played.tournaments[0]), playoffRounds(groups))
  assert.equal(classicWinner(played.tournaments[0]), undefined)
  assert.deepEqual(order(played), ['final'])
  const done = await score(queued(played.tournaments[0])[0], [1,5])
  assert.deepEqual(classicWinner(done.tournaments[0]), final.b)
})
