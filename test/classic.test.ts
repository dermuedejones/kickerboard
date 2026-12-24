import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classicWinner, groupFixtures, groupTable, nextFixtures, playoffRounds, stageName } from '../src/classic.ts'
import type { Match, Tournament } from '../src/types.ts'

function tournament(groups: string[][][], qualifiers: number): Tournament {
  return {
    id: 'cup', name: 'Gruppenturnier', date: '2026-03-16', kind: 'day', finished: false,
    classic: { format: 'mixed', groupCount: groups.length, groups, qualifiers },
    players: groups.flat(2), rounds: [],
  }
}

function singles(count: number, size: number) {
  return Array.from({ length: count }, (_, g) =>
    Array.from({ length: size }, (_, i) => [String.fromCharCode(65 + g) + (i + 1)]))
}

function start(t: Tournament) {
  const id = 'round-' + t.rounds.length
  const matches: Match[] = nextFixtures(t).map((pair, i) => ({ ...pair, id: id + '-' + i, score: null }))
  assert.ok(matches.length)
  t.rounds.push({ id, date: t.date, matches })
  return matches
}

// Make each group finish in draw order, independently of fixture orientation.
function playGroups(t: Tournament) {
  const order = new Map(t.players.map((id, i) => [id, i]))
  for (const match of start(t)) match.score = order.get(match.a[0])! < order.get(match.b[0])! ? [5, 0] : [0, 5]
}

test('round robin schedules every pair once, rotates rests and balances sides', () => {
  for (let n = 2; n <= 16; n++) {
    const groups = singles(1, n)
    const fixtures = groupFixtures(groups)
    assert.equal(fixtures.length, n * (n - 1) / 2)
    const pairs = new Set(fixtures.map(({ a, b }) => [a[0], b[0]].sort().join('-')))
    assert.equal(pairs.size, fixtures.length)
    const width = Math.floor(n / 2)
    for (let first = 0; first < fixtures.length; first += width) {
      const active = fixtures.slice(first, first + width).flatMap(({ a, b }) => [...a, ...b])
      assert.equal(new Set(active).size, width * 2)
    }
    for (const [id] of groups[0]) {
      const left = fixtures.filter(f => f.a[0] === id).length
      const right = fixtures.filter(f => f.b[0] === id).length
      assert.equal(left + right, n - 1)
      assert.ok(Math.abs(left - right) <= 1)
    }
    if (n >= 5) {
      for (let i = 1; i < fixtures.length; i++) {
        const seats = fixtures.slice(i - 1, i + 1).flatMap(({ a, b }) => [...a, ...b])
        assert.equal(new Set(seats).size, 4)
      }
    }
  }
})

test('unequal groups interleave their cycles and retain mixed or fixed double sides', () => {
  const groups = singles(3, 4)
  groups[0].push(['A5'])
  groups[0][0].push('A1b')
  for (const side of groups[1]) side.push(side[0] + 'b')
  const t = tournament(groups, 2)
  const original = structuredClone(t)
  const fixtures = nextFixtures(t)
  assert.deepEqual(fixtures, groupFixtures(groups))
  assert.equal(fixtures.map(f => f.a[0][0]).join(''), 'ABC'.repeat(6) + 'AAAA')
  for (const { a, b } of fixtures) {
    const group = groups.find(g => g.some(side => side[0] === a[0]))!
    for (const side of [a, b]) assert.deepEqual(side, group.find(s => s[0] === side[0]))
  }
  assert.deepEqual(t, original)
})

test('group table uses points, goal difference, goals scored and finally the draw order', () => {
  const [b, c, a] = [['b', 'b2'], ['c'], ['a', 'a2']]
  const t = tournament([[b, c, a], [['x'], ['y'], ['z']]], 2)
  const matches = start(t)
  matches.splice(0, matches.length,
    { id: 'ab', a, b, score: [5, 2] },
    { id: 'bc', a: b, b: c, score: [5, 0] },
    { id: 'ca', a: c, b: a, score: [5, 4] },
    { id: 'xy', a: ['x'], b: ['y'], score: [3, 5] },
    { id: 'xz', a: ['x'], b: ['z'], score: null },
    { id: 'yz', a: ['y'], b: ['z'], score: [0, 5] })
  assert.deepEqual(groupTable(t, 0), [
    { ids: a, played: 2, wins: 1, losses: 1, goalsFor: 9, goalsAgainst: 7, points: 3 },
    { ids: b, played: 2, wins: 1, losses: 1, goalsFor: 7, goalsAgainst: 5, points: 3 },
    { ids: c, played: 2, wins: 1, losses: 1, goalsFor: 5, goalsAgainst: 9, points: 3 },
  ])
  assert.deepEqual(groupTable(t, 1).map(row => [row.ids[0], row.played, row.points]),
    [['z', 1, 3], ['y', 2, 3], ['x', 1, 0]])
  matches[1].score = [5, 2]
  matches[2].score = [5, 2]
  assert.deepEqual(groupTable(t, 0).map(row => row.ids), [b, c, a])
  assert.deepEqual(playoffRounds(t), [])
  assert.deepEqual(nextFixtures(t), [])
})

test('one group advances its top three into a semifinal and a final without a fake bye game', () => {
  const t = tournament([[['a', 'b'], ['c'], ['d', 'e'], ['f']]], 3)
  playGroups(t)
  const table = groupTable(t, 0)
  assert.equal(stageName(t, 0), 'Gruppenphase')
  assert.deepEqual(playoffRounds(t), [
    { name: 'Halbfinale', slots: [[['a', 'b'], null], [['c'], ['d', 'e']]] },
    { name: 'Finale', slots: [[['a', 'b'], null]] }
  ])
  const semi = start(t)
  assert.equal(semi.length, 1)
  assert.deepEqual(nextFixtures(t), [])
  semi[0].score = [1, 5]
  assert.deepEqual(nextFixtures(t), [{ a: ['a', 'b'], b: ['d', 'e'] }])
  const final = start(t)
  assert.equal(classicWinner(t), undefined)
  final[0].score = [2, 5]
  assert.deepEqual(classicWinner(t), ['d', 'e'])
  assert.deepEqual(nextFixtures(t), [])
  assert.deepEqual(groupTable(t, 0), table)
})

test('two groups cross over by place, and the final follows bracket order even for out-of-order scores', () => {
  const t = tournament(singles(2, 3), 2)
  playGroups(t)
  assert.deepEqual(nextFixtures(t), [{ a: ['A1'], b: ['B2'] }, { a: ['B1'], b: ['A2'] }])
  const semis = start(t)
  semis[1].score = [0, 5]
  assert.deepEqual(playoffRounds(t)[1].slots, [[null, ['A2']]])
  assert.deepEqual(nextFixtures(t), [])
  semis[0].score = [1, 5]
  assert.deepEqual(nextFixtures(t), [{ a: ['B2'], b: ['A2'] }])
})

test('three groups produce two quarterfinals, with both byes advancing to their correct slots', () => {
  const t = tournament(singles(3, 3), 2)
  playGroups(t)
  assert.deepEqual(playoffRounds(t).map(r => r.name), ['Viertelfinale', 'Halbfinale', 'Finale'])
  const quarter = start(t)
  assert.equal(quarter.length, 2)
  quarter[1].score = [5, 3]
  assert.deepEqual(playoffRounds(t)[1].slots, [[['A1'], null], [['B1'], quarter[1].a]])
  assert.deepEqual(playoffRounds(t)[2].slots, [[null, null]])
  assert.deepEqual(nextFixtures(t), [])
  quarter[0].score = [0, 5]
  assert.deepEqual(nextFixtures(t), [{ a: ['A1'], b: quarter[0].b }, { a: ['B1'], b: quarter[1].a }])
  for (const semi of start(t)) semi.score = [5, 3]
  assert.deepEqual(nextFixtures(t), [{ a: ['A1'], b: ['B1'] }])
  start(t)[0].score = [5, 3]
  assert.deepEqual(classicWinner(t), ['A1'])
})

test('all supported fields seed each qualifier once and avoid first-game group rematches with multiple groups', () => {
  for (let count = 1; count <= 16; count++) {
    for (let q = 1; q * count <= 64; q++) {
      const field = count * q
      if (field < 2) continue
      const groups = singles(count, Math.max(2, q))
      const t = tournament(groups, q)
      playGroups(t)
      const stages = playoffRounds(t)
      assert.equal(stages.length, Math.ceil(Math.log2(field)))
      assert.equal(stages.at(-1)?.name, 'Finale')
      const ranked = Array.from({ length: q }, (_, place) => groups.map(group => group[place][0])).flat()
      const initial = stages[0].slots
      const byes = initial.filter(([, b]) => !b).map(([a]) => a![0])
      assert.deepEqual(byes.sort(), ranked.slice(0, 2 ** stages.length - field).sort())
      assert.deepEqual(initial.flat().flatMap(side => side ?? []).sort(), ranked.sort())
      if (count > 1) {
        for (const { slots } of stages) {
          for (const [a, b] of slots) if (a && b) assert.notEqual(a[0][0], b[0][0])
        }
      }
      assert.equal(stages.flatMap(r => r.slots).length - byes.length, field - 1)
    }
  }
})

test('stages are named before the draw, and the bracket stays empty until all group games are scored', () => {
  const t = tournament(singles(8, 8), 8)
  const before = structuredClone(t)
  delete before.classic!.groups
  assert.deepEqual(nextFixtures(before), [])
  assert.deepEqual(groupTable(before, 0), [])
  assert.deepEqual(Array.from({ length: 7 }, (_, i) => stageName(before, i)), [
    'Gruppenphase', 'Runde der letzten 64', 'Sechzehntelfinale', 'Achtelfinale',
    'Viertelfinale', 'Halbfinale', 'Finale'
  ])
  playGroups(t)
  t.rounds[0].matches.pop()
  assert.deepEqual(playoffRounds(t), [])
  assert.deepEqual(nextFixtures(t), [])
  assert.equal(classicWinner(t), undefined)
})
