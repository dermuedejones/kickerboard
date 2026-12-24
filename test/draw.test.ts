import assert from 'node:assert/strict'
import test from 'node:test'
import { drawRound, validateRound } from '../src/draw.ts'
import type { Match } from '../src/types.ts'

function randomSeed(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function entrants(n: number) {
  return Array.from({ length: n }, (_, i) => String(i))
}

function participants(matches: Match[]) {
  return matches.flatMap(m => [...m.a, ...m.b])
}

test('auto uses everyone exactly once for every roster of at least two', () => {
  const random = randomSeed(739)
  for (let n = 0; n <= 50; n++) {
    const players = entrants(n)
    const round = drawRound(players, [], 'auto', random)
    if (n < 2) {
      assert.deepEqual(round, [])
      continue
    }
    assert.equal(validateRound(round, players), null)
    assert.equal(participants(round).length, n)
    assert.equal(new Set(round.map(m => m.id)).size, round.length)
    assert.ok(round.every(m => m.id && m.score === null))
    assert.deepEqual(players, entrants(n))
  }
})

test('auto varies the formats over successive rounds and prioritizes doubles', () => {
  const players = entrants(8)
  const history: Match[] = []
  for (let i = 0; i < 9; i++) {
    history.push(...drawRound(players, history, 'auto', randomSeed(i)))
  }
  const seats = [2, 3, 4].map(size =>
    size * history.filter(m => m.a.length + m.b.length === size).length,
  )
  assert.deepEqual(seats, [18, 18, 36])
})

test('fixed formats use the maximum number of matches and rotate byes fairly', () => {
  const random = randomSeed(124)
  for (const [mode, size] of [['single', 2], ['mixed', 3], ['double', 4]] as const) {
    assert.deepEqual(drawRound(entrants(size - 1), [], mode, random), [])
    for (let n = size; n <= 11; n++) {
      const players = entrants(n)
      const counts = Array<number>(n).fill(0)
      const history: Match[] = []
      for (let i = 0; i < n; i++) {
        const round = drawRound(players, history, mode, random)
        assert.equal(round.length, Math.floor(n / size))
        assert.equal(validateRound(round, players), null)
        assert.ok(round.every(m => m.a.length + m.b.length === size))
        for (const id of participants(round)) counts[Number(id)]++
        assert.ok(Math.max(...counts) - Math.min(...counts) <= 1)
        history.push(...round)
      }
    }
  }
})

test('late arrivals get priority when not everyone can play', () => {
  const first = drawRound(entrants(4), [], 'double')
  const players = [...entrants(4), 'neu']
  const next = drawRound(players, first, 'double')
  assert.ok(participants(next).includes('neu'))
  assert.equal(validateRound(next, players), null)
})

test('each of three players gets the solo spot once in three mixed matches', () => {
  const history: Match[] = []
  for (let i = 0; i < 3; i++) {
    history.push(...drawRound(entrants(3), history, 'auto', randomSeed(i)))
  }
  assert.equal(new Set(history.map(m => m.a[0])).size, 3)
})

test('four players meet every opponent or play with every partner in three rounds', () => {
  for (const mode of ['single', 'double'] as const) {
    const history: Match[] = []
    for (let i = 0; i < 3; i++) {
      history.push(...drawRound(entrants(4), history, mode, randomSeed(i)))
    }
    const pairs = history.flatMap(m => mode === 'single' ? [[...m.a, ...m.b]] : [m.a, m.b])
    assert.equal(new Set(pairs.map(pair => [...pair].sort().join(','))).size, 6)
  }
})

test('manual rounds admit either 1v2 orientation and reject illegal assignments', () => {
  const players = entrants(6)
  const match = (a: string[], b: string[]): Match => ({ id: 'm', a, b, score: null })
  const valid = [match(['0'], ['1', '2']), match(['3', '4'], ['5'])]
  assert.equal(validateRound(valid, players), null)
  for (const invalid of [
    [], [match([], ['0'])], [match(['0', '1', '2'], ['3'])], [match(['0'], ['0'])],
    [match(['0'], ['1', '1'])], [match(['0'], ['absent'])], [valid[0], match(['2'], ['3'])],
  ]) {
    assert.ok(validateRound(invalid, players))
  }
})

test('only sequential rounds allow a player to return in another match', () => {
  const players = entrants(4)
  const first: Match = { id: 'm1', a: ['0'], b: ['1', '2'], score: null }
  const next: Match = { id: 'm2', a: ['3', '2'], b: ['0'], score: null }
  assert.ok(validateRound([first, next], players))
  assert.equal(validateRound([first, next], players, true), null)
  for (const invalid of [
    { ...next, a: ['1', '1'] }, { ...next, b: ['2'] },
    { ...next, a: ['1', '2', '3'] }, { ...next, b: [] }, { ...next, b: ['absent'] },
  ]) {
    assert.ok(validateRound([first, invalid], players, true))
  }
})
