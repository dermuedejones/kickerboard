import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://kicker.example'
const target = origin + '/#turnier/demo-cup'
const data = { tournamentId: 'demo-cup', url: 'https://other.invalid/' }

function worker(tabs: string[] = [], notification: { maxActions?: number } = { maxActions: 1 }) {
  const handlers = new Map<string, (event: unknown) => void>()
  const shown: object[] = []
  const actions: string[] = []
  const self = {
    Notification: notification,
    location: { origin },
    addEventListener: (type: string, handler: (event: unknown) => void) => handlers.set(type, handler),
    registration: {
      async showNotification(title: string, options: object) {
        shown.push(structuredClone({ title, ...options }))
      },
    },
    clients: {
      async matchAll() {
        return tabs.map(url => ({ url, async focus() { actions.push('focus ' + url) } }))
      },
      async openWindow(url: string) { actions.push('open ' + url) },
    },
  }
  runInNewContext(source, { self, URL }, { filename: 'public/sw.js' })
  async function dispatch(type: 'push' | 'notificationclick', payload: object, action = '') {
    const pending: Promise<unknown>[] = []
    handlers.get(type)!({
      action,
      data: { json() { if (payload instanceof SyntaxError) throw payload; return payload } },
      notification: { data: payload, close() { actions.push('close') } },
      waitUntil: (work: Promise<unknown>) => pending.push(work),
    })
    await Promise.all(pending)
  }
  return { dispatch, shown, actions }
}

test('push displays the call, grouped by tournament, without carrying an arbitrary target URL', async () => {
  const { dispatch, shown } = worker()
  const message = { ...data, title: 'Du bist dran!', body: 'Dein Spiel beginnt.' }
  await dispatch('push', message)
  await dispatch('push', { ...message, tournamentId: '../other' })
  await dispatch('push', { ...message, tournamentId: undefined })
  await dispatch('push', data)
  await dispatch('push', new SyntaxError('invalid JSON'))
  assert.deepEqual(shown, [{
    title: 'Du bist dran!', body: 'Dein Spiel beginnt.', icon: '/kickerboard-192.png',
    tag: 'kicker-demo-cup', renotify: true, data: { tournamentId: 'demo-cup' },
    actions: [{ action: 'dismiss', title: 'Schließen' }],
  }])
})

test('click focuses only the exact tournament tab, otherwise opens a same-origin route', async () => {
  const unrelated = [target + '-2', 'https://other.invalid/#turnier/demo-cup']
  const existing = worker([...unrelated, target])
  await existing.dispatch('notificationclick', data)
  assert.deepEqual(existing.actions, ['close', 'focus ' + target])
  const absent = worker(unrelated)
  await absent.dispatch('notificationclick', data)
  assert.deepEqual(absent.actions, ['close', 'open ' + target])
})

test('a test notification stays separate from turn alerts and opens the app at the same origin', async () => {
  const { dispatch, shown, actions } = worker()
  const message = { type:'test', title:'Kickerboard', body:'Push funktioniert auf diesem Gerät.' }
  await dispatch('push', { ...message, ...data })
  assert.deepEqual(shown, [{
    title:message.title, body:message.body, icon:'/kickerboard-192.png',
    tag:'kickerboard-push-test', renotify:true, data:{type:'test'},
    actions: [{ action: 'dismiss', title: 'Schließen' }],
  }])
  await dispatch('notificationclick', {type:'test', ...data})
  assert.deepEqual(actions, ['close', 'open ' + origin + '/'])
})

test('Schließen dismisses both turn alerts and test notifications without opening or focusing tabs', async () => {
  for (const tabs of [[], [target, origin + '/']]) {
    const { dispatch, actions } = worker(tabs)
    await dispatch('notificationclick', data, 'dismiss')
    await dispatch('notificationclick', { type: 'test' }, 'dismiss')
    assert.deepEqual(actions, ['close', 'close'])
  }
})

test('browsers without action buttons still receive notifications and handle normal taps', async () => {
  for (const support of [{}, { maxActions: 0 }]) {
    const { dispatch, shown, actions } = worker([], support)
    for (const payload of [data, { type: 'test' }]) {
      await dispatch('push', { ...payload, title: 'Kickerboard', body: 'Test' })
      await dispatch('notificationclick', payload)
    }
    assert.equal(shown.length, 2)
    assert.ok(shown.every(item => !('actions' in item)))
    assert.deepEqual(actions, ['close', 'open ' + target, 'close', 'open ' + origin + '/'])
  }
})

test('invalid tournament IDs close the notification without navigation', async () => {
  for (const tournamentId of [undefined, 123, '../admin', 'abc?next=xyz', 'x'.repeat(101)]) {
    const { dispatch, actions } = worker([target])
    await dispatch('notificationclick', { ...data, tournamentId })
    assert.deepEqual(actions, ['close'])
  }
})
