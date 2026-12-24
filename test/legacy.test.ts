import assert from 'node:assert/strict'
import test from 'node:test'
import { legacyBlocks, mergeLegacyRounds, type LegacyRange } from '../src/legacy.ts'
import type { Round } from '../src/types.ts'

function history(count: number): Round[] {
  return Array.from({ length: count }, (_, i) => ({
    id: 'r' + i, date: '2025-11-17', matches: [{ id: 'm' + i, a: ['a'], b: ['b'], score: null }],
  }))
}

test('only an explicitly chosen subrange merges, preserving original matches and their order', () => {
  const rounds = history(7)
  Object.assign(rounds[1].matches[0], { score: [5, 0], playedAt: 9000 })
  Object.assign(rounds[2].matches[0], { score: [2, 5], playedAt: 3000 })
  rounds[3].matches[0].skipped = true
  const original = structuredClone(rounds)
  assert.equal(mergeLegacyRounds(rounds, null), rounds)
  const updated = mergeLegacyRounds(rounds, [1, 4])
  assert.deepEqual(rounds, original)
  assert.deepEqual(updated, [rounds[0], {
    id: 'r1', date: rounds[1].date, rolling: true, sequential: true,
    matches: rounds.slice(1, 5).flatMap(r => r.matches),
  }, rounds[5], rounds[6]])
  assert.deepEqual(updated.flatMap(r => r.matches), original.flatMap(r => r.matches))
  assert.deepEqual(legacyBlocks(updated), [[2, 3]])
})

test('boundaries include date changes, multiple games, and all explicit markers including false', () => {
  const barriers: Partial<Round>[] = [
    { date: '2025-11-18' }, { matches: history(2).flatMap(r => r.matches) }, { matches: [] },
    { rolling: true }, { rolling: false }, { sequential: true }, { sequential: false },
    { format: 'auto' }, { strategy: 'balanced' }, { ended: 'admin' },
  ]
  for (const barrier of barriers) {
    const rounds = history(6)
    Object.assign(rounds[2], barrier)
    assert.deepEqual(legacyBlocks(rounds), [[0, 1], [3, 5]])
    assert.equal(mergeLegacyRounds(rounds, [1, 4]), rounds)
  }
  const changedDay = history(4)
  changedDay[2].date = changedDay[3].date = '2025-11-18'
  assert.deepEqual(legacyBlocks(changedDay), [[0, 1], [2, 3]])
})

test('singletons and invalid selections are never rewritten, long queues are supported', () => {
  assert.deepEqual(legacyBlocks([]), [])
  assert.deepEqual(legacyBlocks(history(1)), [])
  const rounds = history(130)
  const invalid: LegacyRange[] = [[1, 1], [2, 0], [-1, 2], [0, 130], [0.5, 5], [2, NaN]]
  for (const range of invalid) assert.equal(mergeLegacyRounds(rounds, range), rounds)
  assert.deepEqual(legacyBlocks(rounds), [[0, 129]])
  const merged = mergeLegacyRounds(rounds, [0, 129])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].matches.length, 130)
})
