import assert from 'node:assert/strict'
import test from 'node:test'
import { rankings } from '../src/elo.ts'
import type { Match, Settings } from '../src/types.ts'

const settings: Settings = { k: 32, iterations: 1000, single: 100, mixed: 100, double: 100 }

function game(id: string, a: string, b: string, score: Match['score']): Match {
  return { id, a: [...a], b: [...b], score }
}

test('one finished singles match updates Elo once and keeps newcomers below ranked players', () => {
  const games = [
    game('1', 'A', 'B', [5, 3]),
    game('2', 'B', 'C', null),
    game('3', 'A', 'D', [5, 5]),
    game('4', 'B', 'D', [4, 3]),
    game('5', 'A', 'D', [6, 5]),
    game('6', 'A', 'C', [-1, 5]),
  ]
  assert.deepEqual(rankings(games, settings, 'all', ['C', 'A', 'C']), [
    { id: 'A', rating: 1016, played: 1, wins: 1, losses: 0, goalsFor: 5, goalsAgainst: 3, rank: 1 },
    { id: 'B', rating: 984, played: 1, wins: 0, losses: 1, goalsFor: 3, goalsAgainst: 5, rank: 2 },
    { id: 'C', rating: 1000, played: 0, wins: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, rank: 3 },
  ])
})

test('mixed matches count for everyone overall and only the appropriate side by role', () => {
  const games = [game('1', 'AB', 'C', [2, 5])]
  const all = rankings(games, settings)
  assert.deepEqual(all.map(r => [r.id, r.rating, r.rank]), [['C', 1016, 1], ['A', 984, 2], ['B', 984, 2]])
  assert.deepEqual(rankings(games, settings, 'single'), [all[0]])
  assert.deepEqual(rankings(games, settings, 'double'), all.slice(1).map(r => ({ ...r, rank: 1 })))
  assert.deepEqual(rankings([game('1', 'C', 'AB', [5, 2])], settings), all)
})

test('switching sides keeps separate ratings and statistics for each role', () => {
  const mixed = [game('1', 'A', 'BC', [5, 0]), game('2', 'AD', 'E', [3, 5])]
  const singles = game('3', 'B', 'D', [5, 2])
  const doubles = game('4', 'BC', 'DE', [4, 5])
  const games = [...mixed, singles, doubles]
  const all = rankings(games, settings)
  const solo = rankings(games, settings, 'single')
  const duo = rankings(games, settings, 'double')
  assert.deepEqual(solo, rankings([...mixed, singles], settings, 'single'))
  assert.deepEqual(duo, rankings([...mixed, doubles], settings, 'double'))
  assert.equal(all.find(r => r.id === 'A')?.played, 2)
  assert.equal(solo.find(r => r.id === 'A')?.rating, 1016)
  assert.equal(duo.find(r => r.id === 'A')?.rating, 984)
  for (const row of all) {
    const stats = [...solo, ...duo].filter(r => r.id === row.id)
    for (const field of ['played', 'wins', 'losses', 'goalsFor', 'goalsAgainst'] as const) {
      assert.equal(row[field], stats.reduce((sum, r) => sum + r[field], 0))
    }
  }
})

test('each format scales the K factor independently for every participant', () => {
  const games = [game('1', 'A', 'B', [5, 4]), game('2', 'C', 'DE', [3, 5]), game('3', 'FG', 'HI', [5, 2])]
  const result = rankings(games, { ...settings, k: 40, single: 150, mixed: 75, double: 50 })
  assert.deepEqual(Object.fromEntries(result.map(r => [r.id, r.rating])), {
    A: 1030, B: 970, C: 985, D: 1015, E: 1015, F: 1010, G: 1010, H: 990, I: 990,
  })
})

test('the two possible orders are averaged before rounding', () => {
  const games = [game('1', 'A', 'B', [5, 1]), game('2', 'A', 'C', [5, 1])]
  const table = rankings(games, { ...settings, k: 100, iterations: 2 })
  // First win gains 50, second gains about 42.85. Each opponent goes first once.
  assert.deepEqual(table.map(r => [r.id, r.rating]), [['A', 1093], ['B', 954], ['C', 954]])
})

test('a team is rated by its mean strength, with the same change for both members', () => {
  const games = [game('1', 'A', 'B', [5, 1]), game('2', 'AC', 'DE', [5, 2])]
  const table = rankings(games, { ...settings, k: 100, iterations: 2 })
  // When singles come first, AC enters with (1050 + 1000) / 2 and earns 46.41 each.
  // When doubles come first, both earn 50 and A later earns 42.85 against B.
  assert.deepEqual(Object.fromEntries(table.map(r => [r.id, r.rating])), {
    A: 1095, B: 954, C: 1048, D: 952, E: 952,
  })
})

test('randomized simulations are repeatable, order independent and leave input untouched', () => {
  const games = [
    game('2', 'A', 'B', [5, 0]), game('1', 'A', 'CD', [1, 5]), game('4', 'BC', 'AD', [5, 3]),
    game('3', 'AD', 'C', [4, 5]), game('5', 'A', 'D', [5, 4]), game('6', 'A', 'B', [5, 2]),
  ]
  const original = structuredClone(games)
  const result = rankings(games, settings)
  assert.deepEqual(games, original)
  assert.deepEqual(rankings(games.toReversed(), settings), result)
  assert.deepEqual(rankings(games, settings), result)
  assert.notDeepEqual(rankings(games, { ...settings, iterations: 1 }), result)
  assert.deepEqual(rankings([], settings), [])
})
