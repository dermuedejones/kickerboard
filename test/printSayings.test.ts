import assert from 'node:assert/strict'
import test from 'node:test'
import { sayings, shuffledSayings } from '../src/printSayings.ts'

test('certificates have 50 distinct short sayings and a full deck per cycle', () => {
  const original = [...sayings]
  assert.equal(original.length, 50)
  assert.equal(new Set(original).size, 50)
  for (const text of original) assert.ok(text.trim() && text.length <= 75, text)
  const deck = shuffledSayings()
  assert.deepEqual(deck.toSorted(), original.toSorted())
  deck.shift()
  assert.deepEqual(sayings, original)
})

test('a fresh shuffle cannot repeat the last saying of the previous cycle', t => {
  // Force the shuffle to leave the catalog in order, triggering the boundary swap.
  const random = t.mock.method(Math, 'random', () => 0.999)
  assert.deepEqual(shuffledSayings(), sayings)
  const deck = shuffledSayings(sayings[0])
  assert.notEqual(deck[0], sayings[0])
  assert.deepEqual(deck.toSorted(), sayings.toSorted())
  random.mock.mockImplementation(() => 0)
  assert.notDeepEqual(shuffledSayings(), sayings)
})
