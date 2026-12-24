import assert from 'node:assert/strict'
import test from 'node:test'
import { rankings, scoringLabel, scoringName, scoringText, scoringValue } from '../src/elo.ts'
import { defaults } from '../src/seed.ts'
import type { Match, ScoringMode, Tournament } from '../src/types.ts'

const methods = ['elo', 'points', 'winRate', 'goalDifference'] as const

// Singles against a pair let us test each entrant's record independently.
function soloGames(records: Record<string, [number, number][]>): Match[] {
  return Object.entries(records).flatMap(([id, scores]) =>
    scores.map((score, i) => ({ id: id + i, a: [id], b: ['X', 'Y'], score })))
}

test('points, win rate and goal difference apply their own tiebreakers before sharing ranks', () => {
  const games = soloGames({
    A: [[5, 4], [5, 4]], // two narrow wins
    B: [[5, 0]],         // best goal difference
    C: [[5, 1], [3, 5]], // same difference as D and E, more goals scored
    D: [[5, 3]],
    E: [[5, 3]],
    F: [[4, 5]],
  })
  const table = (method: ScoringMode) => rankings(games, defaults, 'single', ['G', 'H'], method)
    .map(row => [row.id, row.rank, scoringText(row, method)])
  assert.deepEqual(table('points'), [
    ['A', 1, '6'], ['B', 2, '3'], ['C', 3, '3'], ['D', 4, '3'], ['E', 4, '3'],
    ['F', 6, '0'], ['G', 7, '–'], ['H', 7, '–'],
  ])
  assert.deepEqual(table('winRate'), [
    ['A', 1, '100 %'], ['B', 2, '100 %'], ['D', 3, '100 %'], ['E', 3, '100 %'],
    ['C', 5, '50 %'], ['F', 6, '0 %'], ['G', 7, '–'], ['H', 7, '–'],
  ])
  assert.deepEqual(table('goalDifference'), [
    ['B', 1, '+5'], ['A', 2, '+2'], ['C', 3, '+2'], ['D', 4, '+2'], ['E', 4, '+2'],
    ['F', 6, '-1'], ['G', 7, '–'], ['H', 7, '–'],
  ])
})

test('win rates with the same displayed percentage rank by the exact fraction', () => {
  const games = soloGames({
    A: [[5, 0], [1, 5], [2, 5]],
    B: Array.from({ length: 1000 }, (_, i) => i < 333 ? [5, 0] : [4, 5]),
  })
  const rows = rankings(games, defaults, 'single', [], 'winRate')
  assert.deepEqual(rows.map(row => [row.id, row.rank, scoringValue(row, 'winRate'), scoringText(row, 'winRate')]),
    [['A', 1, 33.3, '33,3 %'], ['B', 2, 33.3, '33,3 %']])
})

test('each scoring mode counts mixed results by the player’s side and ignores invalid or open scores', () => {
  const games: Match[] = [
    { id: '1', a: ['A'], b: ['B', 'C'], score: [5, 2] },
    { id: '2', a: ['A', 'D'], b: ['B'], score: [1, 5] },
    ...soloGames({ E: [[5, 5], [6, 5], [4, 2], [-1, 5], [5, 2.5]] }),
    { id: '3', a: ['F'], b: ['B'], score: null },
  ]
  const unused = { ...defaults, get iterations(): number { throw new Error('Unexpected Elo simulation') } }
  for (const method of methods) {
    const settings = method === 'elo' ? defaults : unused
    const singles = rankings(games, settings, 'single', [], method)
    const doubles = rankings(games, settings, 'double', [], method)
    assert.deepEqual(singles.map(r => [r.id, r.wins]).sort(), [['A', 1], ['B', 1]])
    assert.deepEqual(doubles.map(r => [r.id, r.losses]).sort(), [['A', 1], ['B', 1], ['C', 1], ['D', 1]])
    const all = rankings(games, settings, 'all', [], method)
    assert.equal(all.length, 4)
    const a = all.find(row => row.id === 'A')!
    assert.deepEqual([a.played, a.wins, a.losses, a.goalsFor, a.goalsAgainst], [2, 1, 1, 6, 7])
  }
})

test('tournament settings leave all-time Elo unchanged, including shared ranks with unequal margins', () => {
  const date = '2026-03-16'
  const first: Tournament = {
    id: 'cup', name: 'Cup', kind: 'day', finished: false, date, players: ['A', 'B'],
    rounds: [{ id: 'r1', date, matches: [{ id: '1', a: ['A'], b: ['B'], score: [5, 4] }] }],
    scoring: { mode: 'elo', elo: { ...defaults, k: 100 } },
  }
  const second: Tournament = {
    ...first, id: 'league', kind: 'league',
    rounds: [{ id: 'r2', date, matches: [{ id: '2', a: ['B'], b: ['A'], score: [5, 0] }] }],
    scoring: { mode: 'points', elo: defaults },
  }
  for (const cup of [first, second]) {
    const { elo, mode } = cup.scoring!
    const [winner] = rankings(cup.rounds[0].matches, elo, 'all', cup.players, mode)
    assert.equal(scoringValue(winner, mode), cup === first ? 1050 : 3)
  }
  const games = [first, second].flatMap(cup => cup.rounds[0].matches)
  const all = rankings(games, defaults)
  assert.deepEqual(all.map(r => [r.id, r.rank, r.rating]), [['B', 1, 1000], ['A', 1, 1000]])
  assert.deepEqual(rankings(games.toReversed(), defaults, 'all', [], 'elo'), all)
})

test('labels and values for a player awaiting their first game', () => {
  const [row] = rankings([], defaults, 'all', ['A'])
  assert.deepEqual(methods.map(scoringLabel), ['Elo', 'Pkt.', 'Quote', 'Diff.'])
  assert.deepEqual(methods.map(scoringName), ['Elo', 'Klassische Punkte', 'Siegquote', 'Tordifferenz'])
  assert.deepEqual(methods.map(method => scoringValue(row, method)), [1000, 0, 0, 0])
  assert.deepEqual(methods.map(method => scoringText(row, method)), ['1000', '–', '–', '–'])
})
