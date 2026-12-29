import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createTelegramApi, TelegramApiError } from '../src/telegramApi.ts'

const fake = '999:Fake_Key-ForTests'
const bot = { id: 999, is_bot: true, username: 'test_kicker_bot' }
const ok = (result: unknown) => Response.json({ ok: true, result })
const error = (code: number, seconds?: number) => Response.json({
  ok: false, error_code: code, description: 'No disclosure ' + fake, parameters: { retry_after: seconds },
}, { status: code })

function setup(replies: Response[], token = fake) {
  const calls: { url: string, method: string, data: Record<string, unknown> }[] = []
  const api = createTelegramApi(token, async (input, init) => {
    const url = input.toString()
    calls.push({ url, method: url.split('/').at(-1)!, data: JSON.parse(String(init?.body)) })
    assert.equal(init?.method, 'POST')
    assert.equal(init?.credentials, 'omit')
    assert.equal(init?.redirect, 'error')
    assert.ok(init?.signal && !init.signal.aborted)
    const reply = replies.shift()
    if (!reply) throw new Error('Sensitive request ' + url)
    return reply
  })
  return { calls, api }
}

test('Telegram probe only reads identity and webhook status and preserves a managed secret placeholder', async () => {
  const key = '[test_placeholder]'
  const { api, calls } = setup([ok(bot), ok({ url: '' })], key)
  assert.deepEqual(await api.probe(), { id: bot.id, username: bot.username })
  assert.deepEqual(calls.map(c => c.url), ['getMe', 'getWebhookInfo'].map(m => 'https://api.telegram.org/bot' + key + '/' + m))
  const busy = setup([ok(bot), ok({ url: 'https://example.test/secret' })])
  await assert.rejects(busy.api.probe(), /Webhook/)
  assert.deepEqual(busy.calls.map(c => c.method), ['getMe', 'getWebhookInfo'])
})

test('Telegram transport rejects unsafe secrets and hides network errors, server replies and credentials', async () => {
  for (const token of ['', 'abc/../b', 'a?method=x', 'a#x', 'abc\\def', 'a%2fb', 'x\ny']) {
    const { api, calls } = setup([], token)
    await assert.rejects(api.probe(), TelegramApiError)
    assert.equal(calls.length, 0)
  }
  for (const replies of [[], [error(401)], [error(403)], [new Response(fake)], [ok({ ...bot, username: '/invalid' })]]) {
    const { api } = setup(replies)
    await assert.rejects(api.probe(), e => {
      assert.ok(e instanceof TelegramApiError)
      assert.ok(!String(e).includes(fake))
      assert.doesNotMatch(String(e), /Sensitive|https?:|disclosure|\/invalid/)
      return true
    })
  }
})

test('Telegram sends plain text with inline controls, acknowledges callbacks and checks the named group member', async () => {
  const { api, calls } = setup([ok({}), ok(true), ok({ status: 'administrator', user: { id: 7 } }),
    ok({ status: 'creator', user: { id: 8 } }), ok({ status: 'member', user: { id: 9 } }),
    ok({ status: 'creator', user: { id: 2 } }), ok({ status: 'administrator' })])
  const buttons = [[{ text: 'Tabelle', callback_data: 'table' }]]
  await api.send(-100123, '<b>Test</b>', buttons)
  await api.answer('cb')
  assert.equal(await api.isGroupAdmin(-100123, 7), true)
  assert.equal(await api.isGroupAdmin(-100123, 8), true)
  assert.equal(await api.isGroupAdmin(-100123, 9), false)
  assert.equal(await api.isGroupAdmin(-100123, 7), false)
  assert.equal(await api.isGroupAdmin(-100123, 7), false)
  assert.equal(calls[0].url, 'https://api.telegram.org/bot' + fake + '/sendMessage')
  assert.deepEqual(calls[0].data, { chat_id: -100123, text: '<b>Test</b>', link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: buttons } })
  assert.equal(calls[1].method, 'answerCallbackQuery')
  assert.deepEqual(calls[1].data, { callback_query_id: 'cb' })
  assert.equal(calls[2].method, 'getChatMember')
  assert.deepEqual(calls[2].data, { chat_id: -100123, user_id: 7 })
})

test('long polling processes updates serially, suppresses duplicates and stops mid-batch on shutdown', async () => {
  const updates = (...ids: number[]) => ok(ids.map(update_id => ({ update_id })))
  const { api, calls } = setup([updates(8, 9, 9, 10), updates(10, 11, 12)])
  const stop = new AbortController()
  const trace: string[] = []
  await api.poll(9, async u => {
    await setImmediate()
    trace.push('command ' + u.update_id)
    if (u.update_id === 11) stop.abort()
  }, next => trace.push('offset ' + next), () => {}, stop.signal)
  assert.deepEqual(trace, ['offset 10', 'command 9', 'offset 11', 'command 10', 'offset 12', 'command 11'])
  assert.deepEqual(calls.map(c => [c.method, c.data.offset]), [['getUpdates', 9], ['getUpdates', 11]])
  assert.deepEqual(calls[0].data.allowed_updates, ['message', 'callback_query', 'my_chat_member'])
  assert.ok(Number(calls[0].data.timeout) > 0)
})

test('Telegram polling respects conflicts and rate limits, reports recovery and cancels backoff immediately', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  const { api, calls } = setup([error(409), error(429, 17), ok([]), error(503)])
  const status: string[] = []
  const stop = new AbortController()
  const polling = api.poll(1, async () => {}, () => {}, msg => status.push(msg), stop.signal)
  await setImmediate()
  assert.match(status[0], /anderen Anwendung/)
  t.mock.timers.tick(29999)
  await setImmediate()
  assert.equal(calls.length, 1)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.match(status[1], /Zu viele/)
  await assert.rejects(api.send(7, 'Test'), /Zu viele/)
  t.mock.timers.tick(16999)
  await setImmediate()
  assert.equal(calls.length, 2)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(status[2], '')
  assert.equal(calls.length, 3)
  t.mock.timers.tick(500)
  await setImmediate()
  assert.equal(calls.length, 4)
  assert.ok(status.every(s => !s.includes(fake)))
  stop.abort()
  await polling
})

test('stopping an active Telegram poll cancels the HTTP request without an error status', async () => {
  const stop = new AbortController()
  const api = createTelegramApi(fake, async (_, init) => new Promise((_res, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error(fake)))
  }))
  const status: string[] = []
  const pending = api.poll(1, async () => {}, () => {}, message => status.push(message), stop.signal)
  stop.abort()
  await pending
  assert.deepEqual(status, [])
})

test('Telegram request timeout aborts the request and redacts its cause', async t => {
  const timeout = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => timeout.signal)
  const api = createTelegramApi(fake, async (_, init) => new Promise((_res, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error(fake)))
  }))
  const pending = api.probe()
  timeout.abort()
  await assert.rejects(pending, /nicht rechtzeitig geantwortet/)
})
