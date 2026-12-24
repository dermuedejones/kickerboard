import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { generateVAPIDKeys, type PushSubscription, type RequestOptions } from 'web-push'
import { createAuth } from '../src/auth.ts'
import { createPush } from '../src/push.ts'
import { controlRound, queueDefaults } from '../src/schedule.ts'
import type { Match, Session, State } from '../src/types.ts'

const ids = ['a', 'b', 'c', 'd']
const player = (id: string | null): Session => ({ playerId: id, admin: false, pending: null, requests: [] })
const keys = { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') }
const subscription = (id: string) => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + id, keys })
const game = (id: string, a: string, b: string): Match => ({ id, a: [...a], b: [...b], score: null })
function state(version: number, ...matches: Match[]): State {
  const date = '2026-03-16'
  return {
    version,
    players: ids.map(id => ({ id, name: id, image: '' })),
    settings: { k: 32, single: 100, double: 100, mixed: 100, iterations: 1000 },
    tournaments: [{
      id: 'cup', name: 'Dienstagsrunde', date, players: ids, kind: 'day', finished: false,
      rounds: matches.length ? [{ id: 'round', date, sequential: true, matches }] : [],
    }],
  }
}

function setup(t: TestContext, deliver?: (endpoint: string) => Promise<void>) {
  const db = new DatabaseSync(':memory:')
  t.after(() => { if (db.isOpen) db.close() })
  createAuth(db, 'test-only')
  const grant = db.prepare("INSERT INTO auth_sessions (sid, role, playerId, expires) VALUES (?, 'player', ?, ?)")
  for (const id of ids) grant.run('sid-' + id, id, Date.now() + 60_000)
  const calls: { notice: Record<string, string>, options: RequestOptions }[] = []
  // Every instance, including simulated restarts, gets this local sender.
  const sender = async (target: PushSubscription, payload: string, options: RequestOptions) => {
    calls.push({ notice: JSON.parse(payload), options })
    await deliver?.(target.endpoint)
  }
  const push = createPush(db, sender)
  const register = (id: string, value: unknown = subscription(id)) =>
    push.handle('POST', { subscription: value }, player(id), 'sid-' + id)
  const get = (id: string) => push.handle('GET', {}, player(id), 'sid-' + id)
  const registerAll = () => ids.forEach(id => assert.equal(register(id).status, 200))
  const recipients = () => calls.splice(0).map(call => call.notice.playerId).sort()
  return { db, grant, sender, push, calls, recipients, register, registerAll, get }
}

test('only current player sessions control subscriptions and only the public key is exposed', t => {
  const { db, push, sender, register, get } = setup(t)
  for (const session of [player(null), player('b'), { ...player('a'), admin: true }, { ...player(null), pending: 'a' }]) {
    assert.equal(push.handle('POST', { subscription: subscription('a') }, session, 'sid-a').status, 403)
  }
  const initial = get('a').body as { publicKey: string, subscribed: boolean }
  assert.ok(initial.publicKey)
  assert.deepEqual(initial, { publicKey: initial.publicKey, subscribed: false })
  assert.equal(register('a').status, 200)
  assert.equal(register('a').status, 200)
  assert.equal(register('b', subscription('a')).status, 409)
  assert.equal(push.handle('DELETE', {}, player('b'), 'sid-a').status, 403)
  const restarted = createPush(db, sender)
  assert.deepEqual(restarted.handle('GET', {}, player('a'), 'sid-a').body, { ...initial, subscribed: true })
  assert.deepEqual(push.handle('DELETE', {}, player('a'), 'sid-a').body, initial)
})

test('delegated players keep the same push subscription in both admin modes', async t => {
  const { push, recipients } = setup(t)
  const profile = { ...player('a'), canAdmin: true }
  const moderator = { ...profile, admin: true }
  const before = push.handle('GET', {}, profile, 'sid-a')
  assert.equal(before.status, 200)
  const enabled = push.handle('POST', { subscription: subscription('a') }, moderator, 'sid-a')
  assert.equal(enabled.status, 200)
  assert.deepEqual(enabled.body, { ...before.body, subscribed: true })
  assert.deepEqual(push.handle('GET', {}, profile, 'sid-a'), enabled)
  assert.deepEqual(push.handle('GET', {}, moderator, 'sid-a'), enabled)
  assert.equal(push.handle('DELETE', {}, moderator, 'sid-b').status, 403)
  await push.update(state(1), state(2, game('first', 'a', 'b')))
  assert.deepEqual(recipients(), ['a'])
  assert.deepEqual(push.handle('DELETE', {}, moderator, 'sid-a'), before)
  assert.deepEqual(push.handle('GET', {}, profile, 'sid-a'), before)
})

test('a push test reaches only the requesting device and never consumes or replaces game alerts', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 })
  const targets: string[] = []
  const { push, grant, register, calls } = setup(t, async endpoint => { targets.push(endpoint) })
  register('a')
  register('b')
  grant.run('second-device', 'a', Date.now() + 60_000)
  assert.equal(push.handle('POST', { subscription: subscription('second') }, player('a'), 'second-device').status, 200)
  const session = { ...player('a'), canAdmin: true, admin: true }
  const accepted = { status: 200, body: { accepted: true } }
  assert.deepEqual(await push.test(session, 'sid-a'), accepted)
  assert.deepEqual(targets, [subscription('a').endpoint])
  assert.deepEqual(calls[0].notice, { type: 'test', title: 'Kickerboard', body: 'Push funktioniert auf diesem Gerät.' })
  assert.equal(calls[0].options.topic, 'kickerboard-test')
  const before = state(1), after = state(2, game('first', 'a', 'b'))
  await push.update(before, after)
  assert.deepEqual(calls.slice(1).map(call => call.notice.playerId).sort(), ['a', 'a', 'b'])
  assert.ok(calls.slice(1).every(call => call.options.topic !== calls[0].options.topic))
  t.mock.timers.tick(14_999)
  assert.equal((await push.test(player('a'), 'sid-a')).status, 429)
  assert.deepEqual(await push.test(player('b'), 'sid-b'), accepted)
  t.mock.timers.tick(1)
  assert.deepEqual(await push.test(player('a'), 'sid-a'), accepted)
  await push.update(before, after)
  assert.equal(calls.length, 6)
})

test('a push test requires a live matching player session and an allowed active subscription', async t => {
  const { push, register, calls, db } = setup(t)
  assert.equal((await push.test(player('a'), 'sid-a')).status, 409)
  register('a')
  for (const session of [player(null), player('b'), { ...player('a'), admin: true }, { ...player(null), pending: 'a' }]) {
    assert.equal((await push.test(session, 'sid-a')).status, 403)
  }
  db.exec("UPDATE auth_sessions SET expires = 0 WHERE sid = 'sid-a'")
  assert.equal((await push.test(player('a'), 'sid-a')).status, 403)
  register('b')
  db.exec("UPDATE push_subscriptions SET expires = 0 WHERE sid = 'sid-b'")
  assert.equal((await push.test(player('b'), 'sid-b')).status, 409)
  register('c')
  db.exec("UPDATE push_subscriptions SET endpoint = 'https://unknown.invalid/service' WHERE sid = 'sid-c'")
  assert.equal((await push.test(player('c'), 'sid-c')).status, 409)
  assert.deepEqual(calls, [])
})

test('push test errors remove only expired subscriptions and never expose provider details', async t => {
  const { push, registerAll, get } = setup(t, async endpoint => {
    if (endpoint.endsWith('d')) throw new Error('confidential')
    throw { statusCode: endpoint.endsWith('a') ? 404 : endpoint.endsWith('b') ? 410 : 503, body: 'confidential' }
  })
  registerAll()
  for (const id of ids) {
    const result = await push.test(player(id), 'sid-' + id)
    const expired = id === 'a' || id === 'b'
    assert.equal(result.status, expired ? 410 : 502)
    assert.match((result.body as { error: string }).error, /Push/)
    assert.doesNotMatch(JSON.stringify(result.body), /confidential|googleapis|accepted/)
    assert.equal((get(id).body as { subscribed: boolean }).subscribed, !expired)
  }
})

test('a pending push test blocks duplicate requests and a late error preserves a replacement', async t => {
  const { promise, reject } = Promise.withResolvers<void>()
  const { push, register, get, calls } = setup(t, () => promise)
  register('a')
  const result = push.test(player('a'), 'sid-a')
  register('a', subscription('new'))
  assert.equal((await push.test(player('a'), 'sid-a')).status, 429)
  assert.equal(calls.length, 1)
  reject({ statusCode: 410 })
  assert.equal((await result).status, 410)
  assert.equal((get('a').body as { subscribed: boolean }).subscribed, true)
})

test('accepts dedicated HTTPS push services only and rejects malformed or expired keys', t => {
  const { register } = setup(t)
  for (const endpoint of [
    'https://fcm.googleapis.com/fcm/send/aaa', 'https://updates.push.services.mozilla.com/wpush/v2/bbb',
    'https://web.push.apple.com/ccc', 'https://wns2-par02p.notify.windows.com/w/?token=ddd',
  ]) assert.equal(register('a', { endpoint, keys, expirationTime: null }).status, 200)
  for (const endpoint of [
    'not a URL', 'http://fcm.googleapis.com/a', 'https://127.0.0.1/a', 'https://localhost/a',
    'https://fcm.googleapis.com:444/a', 'https://fcm.googleapis.com.evil.invalid/a',
    'https://bad@web.push.apple.com/a', 'https://web.push.apple.com@localhost/a', 'https://unknown.notify.windows.com/a',
  ]) assert.equal(register('a', { endpoint, keys }).status, 400)
  const valid = subscription('a')
  for (const invalid of [null, {}, { ...valid, keys: { ...keys, auth: 'invalid' } },
    { ...valid, keys: { ...keys, p256dh: 'invalid' } }, { ...valid, expirationTime: Date.now() - 1 }]) {
    assert.equal(register('a', invalid).status, 400)
  }
})

test('manual head changes notify all sides once, including a changed seat, skipped and scored games', async t => {
  const { push, registerAll, recipients, calls } = setup(t)
  registerAll()
  const first = state(2, game('one', 'a', 'bc'), game('two', 'bd', 'ac'), game('three', 'b', 'c'))
  await push.update(state(1), first)
  await push.update(state(1), first)
  const { notice, options } = calls[0]
  assert.deepEqual(Object.keys(notice).sort(), ['body', 'matchId', 'playerId', 'title', 'tournamentId'])
  assert.equal(notice.tournamentId, 'cup')
  assert.equal(notice.matchId, 'one')
  assert.ok(notice.title && notice.body.includes('Dienstagsrunde'))
  assert.equal(options.TTL, 60)
  assert.equal(options.timeout, 6000)
  assert.deepEqual(recipients(), ['a', 'b', 'c'])
  const edited = structuredClone(first)
  edited.version++
  edited.tournaments[0].rounds[0].matches[0].b = ['b', 'd']
  await push.update(first, edited)
  assert.deepEqual(recipients(), ['d'])
  const skipped = structuredClone(edited)
  skipped.version++
  skipped.tournaments[0].rounds[0].matches[0].skipped = true
  await push.update(edited, skipped)
  assert.deepEqual(recipients(), ids)
  const scored = structuredClone(skipped)
  scored.version++
  scored.tournaments[0].rounds[0].matches[1].score = [5, 0]
  await push.update(skipped, scored)
  assert.deepEqual(recipients(), ['b', 'c'])
  const finished = state(6, game('never', 'a', 'd'))
  finished.tournaments[0].finished = true
  await push.update(scored, finished)
  assert.deepEqual(recipients(), [])
})

test('rolling notifications ignore older games, paused players and redraws keeping the head', async t => {
  const { push, registerAll, recipients } = setup(t)
  registerAll()
  const previous = state(1, game('old', 'a', 'b'))
  const cup = previous.tournaments[0]
  cup.queue = { ...queueDefaults, mode: 'rolling', format: 'mixed', window: 3 }
  cup.paused = ['a']
  let current = previous
  async function change(action: 'start' | 'pause' | 'redraw', keepFirst = false) {
    const next = structuredClone(current)
    next.version++
    assert.ok(controlRound(next.tournaments[0], action, Date.now(), { keepFirst }))
    await push.update(current, next)
    current = next
    return recipients()
  }
  assert.deepEqual(await change('start'), ['b', 'c', 'd'])
  assert.deepEqual(await change('redraw', true), [])
  assert.deepEqual(await change('pause'), [])
  assert.deepEqual(await change('redraw'), ['b', 'c', 'd'])
})

test('logout, rotation and session expiry cannot transfer subscriptions to another device', async t => {
  const { db, grant, push, registerAll, recipients, get } = setup(t)
  registerAll()
  db.exec("DELETE FROM auth_sessions WHERE playerId IN ('a', 'b')")
  grant.run('new-device', 'b', Date.now() + 60_000)
  db.exec("UPDATE auth_sessions SET expires = 0 WHERE playerId = 'c'")
  push.prune()
  assert.equal(get('a').status, 403)
  assert.equal(get('c').status, 403)
  assert.equal((push.handle('GET', {}, player('b'), 'new-device').body as { subscribed: boolean }).subscribed, false)
  await push.update(state(1), state(2, game('one', 'ab', 'cd')))
  assert.deepEqual(recipients(), ['d'])
})

test('permanently expired endpoints are removed and transient failures retain the subscription', async t => {
  const { push, registerAll, get } = setup(t, async endpoint => {
    throw { statusCode: endpoint.endsWith('a') ? 410 : endpoint.endsWith('b') ? 404 : 503 }
  })
  registerAll()
  await push.update(state(1), state(2, game('one', 'ab', 'cd')))
  assert.deepEqual(ids.map(id => (get(id).body as { subscribed: boolean }).subscribed), [false, false, true, true])
})

test('late failures cannot remove a refreshed subscription or use a closed database', async t => {
  const { promise, reject } = Promise.withResolvers<void>()
  const { db, push, register, get } = setup(t, () => promise)
  register('a')
  const sending = push.update(state(1), state(2, game('one', 'a', 'b')))
  register('a')
  reject({ statusCode: 410 })
  await sending
  assert.equal((get('a').body as { subscribed: boolean }).subscribed, true)
  const closing = push.update(state(2), state(3, game('two', 'a', 'b')))
  db.close()
  await closing
})
