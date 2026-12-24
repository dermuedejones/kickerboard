import assert from 'node:assert/strict'
import test from 'node:test'
import { validateRound } from '../src/draw.ts'
import { controlRound, queueDefaults, queued, reconcile, remainingTime, scheduleRound, status } from '../src/schedule.ts'
import type { Match, QueueSettings, Tournament } from '../src/types.ts'

const now = new Date(2026, 2, 16, 12).getTime()
function tournament(n: number, config: Partial<QueueSettings> = {}) {
  const queue = { ...queueDefaults, mode: 'rolling' as const, running: true, ...config }
  const t: Tournament = {
    id: 'cup', name: 'Test', kind: 'day', finished: false, date: '2025-03-16',
    players: Array.from({ length: n }, (_, i) => String(i)), rounds: [],
  }
  return { ...t, queue }
}

function append(t: Tournament, a: string[], b: string[], score: Match['score'] = null): Match {
  const id = String(t.rounds.length)
  const match = { id, a, b, score }
  t.rounds.push({ id, date: t.date, matches: [match] })
  return match
}
const matches = (t: Tournament) => t.rounds.flatMap(r => r.matches)
const participants = (ms: Match[]) => ms.flatMap(m => [...m.a, ...m.b])

test('legacy, manual, stopped and completed tournaments are not filled or rewritten', () => {
  const legacy: Tournament = tournament(4)
  delete legacy.queue
  append(legacy, ['0'], ['1'])
  const finished = tournament(3)
  finished.finished = true
  for (const t of [legacy, tournament(3, { mode: 'manual' }), tournament(2, { running: false }), finished]) {
    const snapshot = structuredClone(t)
    assert.equal(reconcile(t, now), false)
    assert.deepEqual(t, snapshot)
  }
})

test('registration can start empty and resume scheduling after sign-ups or return from pause', () => {
  const t = tournament(0)
  assert.ok(reconcile(t, now))
  assert.equal(t.queue.startedAt, now)
  for (const players of [[], ['0']]) {
    t.players = players
    assert.equal(reconcile(t, now + 1), false)
    assert.deepEqual(scheduleRound(t, 'auto', 'balanced'), [])
    assert.deepEqual(queued(t), [])
  }
  t.players.push('1')
  t.paused = ['1']
  assert.equal(reconcile(t, now + 2), false)
  t.paused = []
  assert.ok(reconcile(t, now + 3))
  assert.equal(queued(t).length, 5)
})

test('rolling queue fills only vacancies and preserves order on out-of-order results', () => {
  const t = tournament(7)
  assert.ok(reconcile(t, now))
  const initial = queued(t)
  assert.equal(initial.length, 5)
  assert.equal(t.rounds.length, 1)
  assert.equal(t.rounds[0].matches.length, 5)
  assert.equal(t.rounds[0].date, t.date)
  assert.equal(t.rounds[0].id, t.queue.roundId)
  assert.equal(t.rounds[0].rolling, true)
  assert.equal(new Set(initial.map(m => m.id)).size, 5)
  initial[2].score = [5, 1]
  assert.ok(reconcile(t, now + 1))
  assert.equal(matches(t).length, 6)
  assert.equal(t.rounds.length, 1)
  assert.deepEqual(queued(t).slice(0, 4), initial.filter(m => !m.score))
  for (let i = 0; i < 50; i++) assert.equal(reconcile(t, now + i), false)
  assert.equal(matches(t).length, 6)
})

test('postponement preserves original ordering and a full window without deleting surplus games', () => {
  const t = tournament(5, { window: 2, format: 'single' })
  reconcile(t, now)
  const [first, next] = queued(t)
  t.paused = [first.a[0]]
  assert.ok(reconcile(t, now))
  assert.equal(status(t, first), 'postponed')
  assert.equal(queued(t)[0], next)
  assert.equal(queued(t).length, 2)
  assert.ok(!participants(queued(t)).includes(first.a[0]))
  assert.equal(reconcile(t, now), false)
  t.paused = []
  assert.equal(reconcile(t, now), false)
  assert.deepEqual(queued(t), [first, next])
  assert.equal(matches(t).length, 3)
  assert.equal(t.rounds.length, 1)
  first.score = [3, 5]
  assert.equal(reconcile(t, now), false)
  assert.deepEqual(queued(t), matches(t).slice(1))
})

test('skipping is permanent in either mode, scores and non-paused games stay intact', () => {
  for (const mode of ['manual', 'rolling'] as const) {
    const t = tournament(4, { mode, pause: 'skip', window: 2 })
    const done = append(t, ['0'], ['1'], [5, 3])
    const skipped = append(t, ['2'], ['0', '1'])
    const open = append(t, ['2'], ['3'])
    t.paused = ['0']
    assert.ok(reconcile(t, now))
    assert.equal(status(t, done), 'played')
    assert.equal(skipped.skipped, true)
    assert.equal(status(t, open), 'pending')
    assert.ok(!participants(queued(t)).includes('0'))
    assert.ok(!participants(scheduleRound(t, 'auto', 'balanced')).includes('0'))
    t.paused = []
    assert.equal(status(t, skipped), 'skipped')
    assert.equal(reconcile(t, now + 1), false)
    assert.equal(queued(t).length, mode === 'manual' ? 1 : 2)
  }
})

test('game cap reserves postponed games, replaces skipped games and stops when scores reach the cap', () => {
  const t = tournament(5, { limit: 3 })
  append(t, ['0'], ['1'], [5, 0])
  const first = append(t, ['0'], ['2'])
  t.paused = ['0']
  reconcile(t, now)
  assert.equal(queued(t).length, 1)
  assert.equal(matches(t).length, 3)
  t.queue.pause = 'skip'
  assert.ok(reconcile(t, now + 1))
  assert.ok(first.skipped)
  assert.equal(queued(t).length, 2)
  assert.equal(matches(t).filter(m => !m.skipped).length, 3)
  for (const m of queued(t)) m.score = [0, 5]
  assert.ok(reconcile(t, now + 2))
  assert.equal(t.queue.running, false)
  assert.equal(queued(t).length, 0)
  assert.equal(reconcile(t, now + 3), false)
})

test('time limit ends the round exactly at the boundary and cancels outstanding games', () => {
  const t = tournament(2, { minutes: 1, window: 2 })
  t.kind = 'league'
  reconcile(t, now)
  assert.equal(t.rounds[0].date, '2026-03-16')
  queued(t)[0].score = [5, 4]
  assert.ok(reconcile(t, now + 59_999))
  assert.equal(queued(t).length, 2)
  queued(t)[0].score = [5, 4]
  assert.ok(reconcile(t, now + 60_000))
  assert.equal(t.queue.running, false)
  assert.equal(t.queue.roundId, undefined)
  assert.equal(t.rounds[0].ended,'time')
  assert.deepEqual(t.rounds[0].matches.map(m=>status(t,m)),['played','played','cancelled'])
  assert.equal(queued(t).length, 0)
  assert.equal(reconcile(t, now + 60_001), false)
})

test('a reached game limit ends even a paused round and never restores postponed games', () => {
  const t = tournament(5, {window:3,format:'single'})
  reconcile(t,now)
  const round = t.rounds[0]
  const first = round.matches[0]
  t.paused = [first.a[0]]
  reconcile(t,now+1)
  assert.equal(status(t,first),'postponed')
  assert.equal(queued(t).length,3)
  assert.ok(controlRound(t,'pause',now+2))
  const played = queued(t)[0]
  t.queue.limit = 1
  assert.equal(reconcile(t,now+3),false)
  played.score = [5,1]
  assert.ok(reconcile(t,now+4))
  assert.equal(round.ended,'limit')
  assert.equal(t.queue.roundId,undefined)
  assert.deepEqual(played.score,[5,1])
  assert.ok(round.matches.every(m=>m===played || m.cancelled && m.skipped))
  t.paused = []
  assert.equal(reconcile(t,now+5),false)
  assert.deepEqual(queued(t),[])
  assert.equal(controlRound(t,'resume',now+6),false)
})

test('throughput uses the largest sides and covers the field within a rotation', () => {
  for (let n = 2; n <= 14; n++) {
    const t = tournament(n, { strategy: 'throughput' })
    const manual = scheduleRound(t, 'auto', 'throughput')
    assert.equal(participants(manual).length, n)
    assert.equal(manual.length, Math.ceil(n / 4))
    assert.equal(validateRound(manual, t.players), null)
    reconcile(t, now)
    assert.ok(queued(t).every(m => m.a.length + m.b.length === Math.min(4, n)))
    assert.equal(new Set(participants(queued(t).slice(0, Math.ceil(n / 4)))).size, n)
  }
})

test('balancing lets late entrants catch up after manual rounds', () => {
  const t = tournament(6, { strategy: 'balanced', window: 3 })
  for (let i = 0; i < 3; i++) append(t, ['0', '1'], ['2', '3'], [2, 5])
  assert.deepEqual(participants(scheduleRound(t, 'auto', 'balanced')).sort(), ['4', '5'])
  assert.equal(participants(scheduleRound(t, 'auto', 'throughput')).length, 6)
  reconcile(t, now)
  for (const m of queued(t)) assert.deepEqual(participants([m]).sort(), ['4', '5'])
  assert.equal(participants(matches(t)).length, 18)
})

test('manual scheduling considers byes and playable reservations, ignoring paused or skipped matches', () => {
  const t = tournament(5, { mode: 'manual', limit: 1, window: 1 })
  append(t, ['1'], ['2'], [5, 0])
  append(t, ['1'], ['2'])
  append(t, ['3'], ['4']).skipped = true
  append(t, ['0'], ['3'])
  t.paused = ['0']
  assert.deepEqual(participants(scheduleRound(t, 'single', 'balanced')).sort(), ['3', '4'])
  assert.equal(participants(scheduleRound(t, 'single', 'throughput')).length, 4)
  t.paused = []
  assert.equal(queued(t).length, 2)
})

test('forced formats need enough eligible players, and balance persists across many refills', () => {
  for (const [mode, size] of [['single', 2], ['mixed', 3], ['double', 4]] as const) {
    const t = tournament(size - 1, { format: mode, window: 1 })
    reconcile(t, now)
    assert.deepEqual(queued(t), [])
    t.players.push('a', 'b', 'c')
    const counts = new Map(t.players.map(id => [id, 0]))
    for (let i = 0; i < 25; i++) {
      assert.ok(reconcile(t, now + i))
      const m = queued(t)[0]
      assert.equal(validateRound([m], t.players), null)
      assert.equal(m.a.length + m.b.length, size)
      for (const id of participants([m])) counts.set(id, counts.get(id)! + 1)
      assert.ok(Math.max(...counts.values()) - Math.min(...counts.values()) <= 1)
      m.score = [5, 3]
    }
  }
})

test('manual batches produce exactly the requested count and leave the tournament unchanged', () => {
  for (const strategy of ['balanced', 'throughput'] as const) {
    const t = tournament(8, { mode: 'manual', limit: 1, window: 1 })
    t.paused = ['7']
    const snapshot = structuredClone(t)
    for (const mode of ['single', 'mixed', 'double', 'auto'] as const) {
      const oneWave = scheduleRound(t, mode, strategy)
      assert.equal(validateRound(oneWave, t.players), null)
      assert.equal(scheduleRound(t, mode, strategy, 1).length, 1)
      const batch = scheduleRound(t, mode, strategy, 17)
      assert.equal(batch.length, 17)
      assert.equal(new Set(batch.map(m => m.id)).size, batch.length)
      assert.equal(validateRound(batch, t.players, true), null)
      assert.ok(batch.every(m => m.score === null))
      const size = { single: 2, mixed: 3, double: 4, auto: strategy === 'throughput' ? 4 : 0 }[mode]
      const counts = Array<number>(7).fill(0)
      for (const m of batch) {
        const ids = participants([m])
        assert.ok(!ids.includes('7'))
        if (size) assert.equal(ids.length, size)
        for (const id of ids) counts[Number(id)]++
        assert.ok(Math.max(...counts) - Math.min(...counts) <= 1)
      }
    }
    assert.deepEqual(t, snapshot)
  }
})

test('manual batches respect the size bounds and require enough active players for the chosen format', () => {
  const t = tournament(4, { mode: 'manual' })
  for (const count of [0, -1, 0.5, 101, Infinity, NaN]) {
    assert.deepEqual(scheduleRound(t, 'auto', 'balanced', count), [])
  }
  t.paused = ['2', '3']
  const long = scheduleRound(t, 'auto', 'balanced', 100)
  assert.equal(long.length, 100)
  assert.equal(validateRound(long, ['0', '1'], true), null)
  for (const strategy of ['balanced', 'throughput'] as const) {
    for (const mode of ['mixed', 'double'] as const) {
      assert.deepEqual(scheduleRound(t, mode, strategy, 8), [])
    }
    assert.deepEqual(scheduleRound(tournament(1), 'auto', strategy, 8), [])
  }
})

test('sequential draws consider earlier results, open reservations and games just assigned', () => {
  const t = tournament(6, { mode: 'manual' })
  append(t, ['0', '1'], ['2', '3'], [2, 5])
  append(t, ['1', '2'], ['0', '3'])
  append(t, ['4'], ['5']).skipped = true
  const balanced = scheduleRound(t, 'auto', 'balanced', 2)
  for (const match of balanced) assert.deepEqual(participants([match]).sort(), ['4', '5'])
  const full = scheduleRound(t, 'auto', 'throughput', 2)
  assert.equal(participants(full).length, 8)
  assert.equal(new Set(participants(full)).size, 6)
})

test('sequential games rotate all six doubles partnerships and all three solo roles', () => {
  for (const strategy of ['balanced', 'throughput'] as const) {
    const t = tournament(4, { mode: 'manual' })
    append(t, ['0', '1'], ['2', '3'], [5, 2])
    const pairs = [...matches(t), ...scheduleRound(t, 'double', strategy, 2)].flatMap(m => [m.a, m.b])
    assert.equal(new Set(pairs.map(pair => [...pair].sort().join(','))).size, 6)
    const mixed = scheduleRound(tournament(3), 'auto', strategy, 3)
    assert.deepEqual(mixed.map(m => m.a[0]).sort(), ['0', '1', '2'])
    assert.ok(mixed.every(m => m.b.length === 2))
  }
})

test('pausing freezes the active timer across multiple breaks and refills the same round on resume', () => {
  const t = tournament(2, {running:false, window:2, minutes:1})
  assert.equal(controlRound(t,'start',now),true)
  const round = t.rounds[0]
  assert.equal(controlRound(t,'start',now),false)
  assert.equal(controlRound(t,'pause',now+10_000),true)
  assert.equal(controlRound(t,'pause',now+15_000),false)
  const first = queued(t)[0]
  first.score = [5,3]
  assert.equal(reconcile(t,now+600_000),false)
  assert.equal(queued(t).length,1)
  assert.equal(remainingTime(t.queue,now+600_000),50_000)
  assert.equal(controlRound(t,'resume',now+600_000),true)
  assert.equal(queued(t).length,2)
  assert.equal(t.rounds[0],round)
  assert.equal(controlRound(t,'pause',now+610_000),true)
  assert.equal(controlRound(t,'resume',now+620_000),true)
  assert.equal(remainingTime(t.queue,now+620_000),40_000)
  assert.equal(reconcile(t,now+659_999),false)
  assert.equal(reconcile(t,now+660_000),true)
  assert.equal(t.queue.running,false)
  assert.equal(controlRound(t,'resume',now+660_001),false)
  assert.equal(round.ended,'time')
  assert.equal(controlRound(t,'end',now+660_002),false)
  assert.equal(t.queue.roundId,undefined)
  assert.equal(t.queue.startedAt,null)
  assert.equal(t.queue.pausedMs,undefined)
  assert.deepEqual(round.matches[0].score,[5,3])
  assert.ok(round.matches.slice(1).every(m=>m.skipped))
  assert.equal(controlRound(t,'start',now+660_003),true)
  assert.equal(t.rounds.length,2)
  assert.notEqual(t.rounds[1].id,round.id)
  assert.equal(remainingTime(t.queue,now+660_003),60_000)
})

test('starting the next round closes its predecessor while a mode change alone keeps the live games', () => {
  const t = tournament(4, {running:false, window:3,format:'double'})
  const older = append(t,['2'],['3'])
  const prior = append(t,['0'],['1'])
  assert.ok(controlRound(t,'start',now))
  assert.equal(t.rounds[1].ended,'next')
  assert.equal(t.rounds[1].matches[0].cancelled,true)
  const drawn = [...queued(t)]
  assert.equal(drawn.length,3)
  assert.ok(!drawn.includes(prior))
  assert.ok(controlRound(t,'pause',now+1))
  assert.ok(controlRound(t,'end',now+2))
  assert.equal(older.skipped,undefined)
  assert.ok(drawn.every(m=>m.skipped && m.cancelled))
  assert.ok(controlRound(t,'start',now+3))
  const games = queued(t)
  assert.ok(controlRound(t,'pause',now+4))
  const history=structuredClone(t.rounds)
  t.queue.mode = 'manual'
  assert.equal(reconcile(t,now+5),true)
  assert.equal(t.queue.roundId,undefined)
  assert.equal(t.queue.running,false)
  assert.deepEqual(t.rounds,history)
  assert.deepEqual(queued(t),[older,...games])
  assert.equal(reconcile(t,now+6),false)
})

test('failed starts preserve existing games, successful starts release only the previous reservations', () => {
  const t = tournament(3,{running:false,format:'double'})
  const old = append(t,['0'],['1'])
  assert.equal(controlRound(t,'start',now),false)
  assert.equal(t.rounds.length,1)
  assert.equal(t.rounds[0].ended,undefined)
  t.players.push('3')
  t.queue.limit = 1
  const previous = append(t,['0'],['1'])
  assert.equal(controlRound(t,'start',now),false)
  assert.equal(t.rounds.length,2)
  assert.deepEqual(matches(t),[old,previous])
  assert.equal(t.queue.running,false)
  t.queue.limit = 2
  assert.ok(controlRound(t,'start',now))
  assert.equal(t.rounds[1].matches[0].cancelled,true)
  assert.equal(old.skipped,undefined)
  assert.equal(queued(t).length,1)
})

test('redraw gives an unassigned late arrival a place even with just one game in the window', () => {
  for (const strategy of ['balanced', 'throughput'] as const) {
    for (const [mode, n] of [['single', 2], ['mixed', 3], ['double', 4]] as const) {
      const t = tournament(n,{ window:1, strategy, format:mode, limit:1 })
      reconcile(t, now)
      const [old] = queued(t)
      t.players.push('late','paused')
      t.paused = ['paused']
      assert.equal(controlRound(t,'redraw',now+1),true)
      const [next] = queued(t)
      assert.notEqual(next.id,old.id)
      assert.equal(matches(t).length,1)
      assert.equal(participants([next]).length,n)
      assert.ok(participants([next]).includes('late'))
      assert.ok(!participants([next]).includes('paused'))
      assert.equal(t.queue.startedAt,now)
    }
  }
})

test('redraw uses the latest format and does not lose reservations if the roster is too small', () => {
  const t = tournament(3,{ window:3,format:'single' })
  reconcile(t,now)
  t.queue.format='double'
  const original = structuredClone(t)
  assert.equal(controlRound(t,'redraw',now+1),false)
  assert.deepEqual(t,original)
  t.players.push('new')
  assert.equal(controlRound(t,'redraw',now+2),true)
  const fresh = queued(t)
  assert.equal(fresh.length,3)
  for(const game of fresh) {
    assert.equal(game.a.length,2)
    assert.equal(game.b.length,2)
    assert.deepEqual(participants([game]).sort(),[...t.players].sort())
  }
})
