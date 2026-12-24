import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { emojis, type Emoji, type ReactionKind } from '../src/emoji.ts'
import { createGallery } from '../src/gallery.ts'
import { createReactions } from '../src/reactions.ts'
import { demoId, seed } from '../src/seed.ts'
import type { Session } from '../src/types.ts'

const guest: Session = { playerId: null, pending: null, admin: false, requests: [] }
const player: Session = { ...guest, playerId: 'fan' }
const admin: Session = { ...guest, admin: true }
const base = '/api/reactions'
const match = 'demo-game-1-0'
const other = 'second-cup'

function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const state = seed()
  state.players.push({ id: 'fan', name: 'Private profile', image: '' })
  state.tournaments.push({ ...state.tournaments[0], id: other, rounds: [] })
  const gallery = createGallery(db)
  let reactions = createReactions(db)
  function client(session = guest, sid = 'first-private-session', tournament = demoId) {
    const request = (method: string, body: Record<string, unknown> = {}, tag?: string, path = base + '/' + tournament) =>
      reactions.handle(path, method, body, state, session, sid, tag)
    return {
      request,
      get: (tag?: string) => request('GET', {}, tag),
      overview: (tag?: string) => request('GET', {}, tag, base),
      react: (kind: ReactionKind, id: string, emoji: Emoji | null, tag?: string) =>
        request('POST', { kind, id, emoji }, tag)
    }
  }
  return {
    db, state, client, prune: () => reactions.prune(state), restart: () => { reactions = createReactions(db) },
    gallery: (method: string, body: Record<string, unknown>, id = '') =>
      gallery.handle('/api/gallery/' + demoId + (id ? '/' + id : ''), method, body, state, admin, 'moderator')
  }
}

test('one emoji per target and viewer, anonymous counts, idempotent changes and removals', t => {
  const { client, state, restart } = setup(t)
  const original = structuredClone(state)
  const first = client(), second = client(guest, 'second-private-session')
  const empty = first.get()
  assert.deepEqual(empty.body, { items: [] })
  assert.ok(empty.etag)
  assert.equal(first.get(empty.etag).status, 304)
  const vote = first.react('match', match, '❤️')
  assert.equal(vote.status, 200)
  assert.deepEqual(vote, first.get(empty.etag))
  assert.deepEqual(first.react('match', match, '❤️', vote.etag), vote)
  assert.deepEqual(second.get(vote.etag).body, {
    items: [{ kind: 'match', id: match, counts: { '❤️': 1 }, mine: null }]
  })
  second.react('match', match, '❤️')
  assert.deepEqual(first.get(vote.etag).body, {
    items: [{ kind: 'match', id: match, counts: { '❤️': 2 }, mine: '❤️' }]
  })
  const changed = first.react('match', match, '🔥')
  assert.deepEqual(changed.body, {
    items: [{ kind: 'match', id: match, counts: { '❤️': 1, '🔥': 1 }, mine: '🔥' }]
  })
  restart()
  assert.deepEqual(first.get().body, changed.body)
  const removed = first.react('match', match, null)
  assert.deepEqual(removed, first.react('match', match, null))
  assert.deepEqual(second.react('match', match, null).body, { items: [] })
  assert.deepEqual(state, original)
})

test('all twelve reactions are counted separately on the same game', t => {
  const { client } = setup(t)
  assert.deepEqual(emojis, ['👍', '❤️', '😂', '🔥', '👏', '😮', '⚽', '🥅', '🎉', '🥳', '🙌', '📣'])
  for (const [i, emoji] of emojis.entries()) {
    assert.equal(client(guest, 'viewer-' + i).react('match', match, emoji).status, 200)
  }
  const counts = Object.fromEntries(emojis.map(emoji => [emoji, 1]))
  assert.deepEqual(client().get().body, { items: [{ kind: 'match', id: match, counts, mine: null }] })
})

test('players retain identity across admin toggles and devices, pure admins share a separate reaction', t => {
  const { client } = setup(t)
  const first = client(player)
  const delegated = client({ ...player, canAdmin: true, admin: true }, 'different-device')
  const changed = delegated.react('tournament', demoId, '😂')
  assert.deepEqual(first.get(), changed)
  assert.equal(client({ ...player, canAdmin: true }).get(changed.etag).status, 304)
  first.react('tournament', demoId, '👍')
  const owner = client(admin, 'owner')
  const saved = owner.react('tournament', demoId, '👏')
  assert.deepEqual(client(admin, 'other-owner').get(), saved)
  const waiting = client({ ...guest, pending: 'fan' }, 'waiting')
  waiting.react('tournament', demoId, '😮')
  assert.deepEqual(delegated.get().body, {
    items: [{ kind: 'tournament', id: demoId, counts: { '👍': 1, '👏': 1, '😮': 1 }, mine: '👍' }]
  })
  assert.equal(waiting.get().etag, client(guest, 'waiting').get().etag)
  assert.doesNotMatch(JSON.stringify(delegated.get()), /Private profile|first-private-session|different-device/)
})

test('overview shows only tournament reactions, with viewer-specific caching independent of match changes', t => {
  const { client } = setup(t)
  const first = client(), second = client(guest, 'second-session', other)
  const before = first.overview()
  assert.ok(before.etag)
  assert.deepEqual(before.body, { items: [] })
  first.react('match', match, '🔥')
  assert.equal(first.overview(before.etag).status, 304)
  first.react('tournament', demoId, '❤️')
  const detail = first.get()
  second.react('tournament', other, '👍')
  assert.equal(first.get(detail.etag).status, 304)
  const overview = first.overview(before.etag)
  assert.deepEqual(overview.body, { items: [
    { kind: 'tournament', id: demoId, counts: { '❤️': 1 }, mine: '❤️' },
    { kind: 'tournament', id: other, counts: { '👍': 1 }, mine: null }
  ] })
  assert.equal(first.overview(overview.etag).status, 304)
  assert.equal(second.overview(overview.etag).status, 200)
  second.react('tournament', other, null)
  assert.equal(first.overview(overview.etag).status, 200)
  assert.equal(first.request('POST', { kind: 'tournament', id: demoId, emoji: '🔥' }, undefined, base).status, 405)
})

test('gallery target type and tournament must match, deletion clears reactions and invalidates polling', t => {
  const { client, gallery } = setup(t)
  const jpeg = readFileSync(new URL('../public/images/lena.jpg', import.meta.url))
  const first = client(), second = client(guest, 'other', other)
  for (const kind of ['photo', 'entry'] as const) {
    const post = kind === 'entry' ? { kind, text: 'Gut gespielt!' }
      : { kind, image: 'data:image/jpeg;base64,' + jpeg.toString('base64') }
    const { id } = gallery('POST', post).body as { id: string }
    assert.ok(id)
    assert.equal(first.react(kind === 'photo' ? 'entry' : 'photo', id, '🔥').status, 404)
    assert.equal(second.react(kind, id, '🔥').status, 404)
    const result = first.react(kind, id, '👍')
    assert.deepEqual(result.body, { items: [{ kind, id, counts: { '👍': 1 }, mine: '👍' }] })
    assert.equal(gallery('DELETE', {}, id).status, 200)
    const fresh = first.get(result.etag)
    assert.equal(fresh.status, 200)
    assert.deepEqual(fresh.body, { items: [] })
    assert.equal(first.react(kind, id, '👍').status, 404)
  }
})

test('pruning removes deleted players, matches and tournaments without affecting other viewers', t => {
  const { state, client, prune } = setup(t)
  const first = client(), second = client(guest, 'second', other)
  first.react('match', match, '🔥')
  first.react('tournament', demoId, '👏')
  client(player).react('tournament', demoId, '👏')
  const stale = second.react('tournament', other, '❤️')
  const before = first.get(), overview = first.overview()
  const removed = state.tournaments.pop()!
  state.players.pop()
  state.tournaments[0].rounds.shift()
  prune()
  const kept = { items: [{ kind: 'tournament', id: demoId, counts: { '👏': 1 }, mine: '👏' }] }
  assert.deepEqual(first.get(before.etag).body, kept)
  assert.deepEqual(first.overview(overview.etag).body, kept)
  assert.deepEqual(second.get(stale.etag), { status: 200, body: { items: [] } })
  assert.equal(second.react('tournament', other, '👍').status, 404)
  state.tournaments.push(removed)
  assert.deepEqual(second.get().body, { items: [] })
})

test('rejects invalid emoji, paths, methods, missing sessions and targets outside the tournament', t => {
  const { client } = setup(t)
  const viewer = client()
  const valid = { kind: 'tournament', id: demoId, emoji: '👍' }
  for (const body of [
    {}, { ...valid, kind: 'player' }, { ...valid, id: 1 }, { ...valid, id: '' },
    { ...valid, emoji: '💣' }, { ...valid, emoji: ['👍'] }, { ...valid, emoji: undefined }
  ]) assert.equal(viewer.request('POST', body).status, 400)
  assert.equal(viewer.request('DELETE').status, 405)
  assert.equal(viewer.request('GET', {}, undefined, base + '/').status, 404)
  assert.equal(client(guest, '', demoId).request('POST', valid).status, 403)
  assert.equal(client(guest, 's', 'absent').request('POST', valid).status, 404)
  assert.equal(viewer.react('tournament', other, '👏').status, 404)
  assert.equal(client(guest, 's', other).react('match', match, '👍').status, 404)
  assert.deepEqual(viewer.get().body, { items: [] })
})

test('rate limits span tournaments and restarts, while retries and undo remain available', t => {
  const { client, restart } = setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const first = client(), second = client(guest, 'first-private-session', other)
  const changes = Array.from({ length: 60 }, (_, i) => emojis[i % emojis.length])
  for (const emoji of changes) assert.equal(first.react('match', match, emoji).status, 200)
  restart()
  assert.equal(second.react('tournament', other, '🔥').status, 429)
  assert.equal(first.react('match', match, changes.at(-1)!).status, 200)
  assert.equal(first.react('match', match, null).status, 200)
  t.mock.timers.tick(60_000)
  assert.equal(second.react('tournament', other, '🔥').status, 200)
})

test('guest storage is bounded and leaves room for confirmed players', t => {
  const { db, client } = setup(t)
  db.prepare(`WITH RECURSIVE guests(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM guests WHERE n < 5000)
    INSERT INTO reactions SELECT ?, 'tournament', ?, 'guest:' || n, '🔥' FROM guests`).run(demoId, demoId)
  assert.equal(client().react('tournament', demoId, '👍').status, 409)
  assert.equal(client(player).react('tournament', demoId, '👍').status, 200)
  assert.equal(client(guest, '1').react('tournament', demoId, null).status, 200)
  assert.equal(client().react('tournament', demoId, '👍').status, 200)
})
