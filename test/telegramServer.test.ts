import assert from 'node:assert/strict'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from '../server.ts'
import type { TelegramButton, TelegramUpdate } from '../src/telegramApi.ts'
import type { TelegramStatus } from '../src/telegramTypes.ts'
import type { State } from '../src/types.ts'

const botKey = '1234:test'
const adminKey = 'private-test-owner'
const group = -1004050
const admin = 101
const sarah = 102
const groupAdmin = 103
const jonas = 104
const bot = { id: 1234, is_bot: true, username: 'ExampleBot' }
const codePattern = /\b[A-Z0-9]{10}\b/
type Outgoing = { chat_id: number, text: string, reply_markup?: { inline_keyboard: TelegramButton[][] } }

// Keep getUpdates pending, as the real Bot API does. A new request containing
// the next offset lets each test wait for a command without fixed sleeps.
function fakeTelegram() {
  const updates: TelegramUpdate[] = []
  const sent: Outgoing[] = []
  const methods: string[] = []
  let wake: (() => void) | undefined
  let id = 100
  let offset = 0
  const ok = (result: unknown) => Response.json({ ok: true, result })
  const telegramFetch: typeof fetch = async (input, init) => {
    const url = input.toString()
    const prefix = 'https://api.telegram.org/bot' + botKey + '/'
    assert.ok(url.startsWith(prefix))
    const method = url.slice(prefix.length)
    methods.push(method)
    const body = JSON.parse(String(init?.body))
    switch (method) {
      case 'getMe': return ok(bot)
      case 'getWebhookInfo': return ok({ url: '' })
      case 'getChatMember': return ok({ user: { id: body.user_id },
        status: body.chat_id === group && body.user_id === groupAdmin ? 'administrator' : 'member' })
      case 'sendMessage': sent.push(body); return ok({ message_id: sent.length })
      case 'answerCallbackQuery': return ok(true)
      case 'getUpdates': {
        offset = body.offset
        while (updates.length && updates[0].update_id < offset) updates.shift()
        if (!updates.length) {
          const pending = Promise.withResolvers<void>()
          wake = pending.resolve
          init?.signal?.addEventListener('abort', wake, { once: true })
          await pending.promise
          init?.signal?.removeEventListener('abort', wake)
        }
        init?.signal?.throwIfAborted()
        wake = undefined
        return ok(updates)
      }
      default: throw new Error('Unexpected bot method')
    }
  }
  async function send(chatId: number, command: string, sender = chatId, callback?: string) {
    const first = sent.length
    const from = { id: sender, first_name: 'Member ' + sender }
    const chat = chatId < 0 ? { id: chatId, type: 'supergroup', title: 'Kickerabend' } : { id: chatId, type: 'private' }
    const date = Math.floor(Date.now() / 1000)
    const message = { from, chat, date, message_id: ++id, text: command }
    if (command === 'removed') {
      updates.push({ update_id: id, my_chat_member: { chat, from, date, new_chat_member: { status: 'kicked' } } })
    } else if (callback) {
      updates.push({ update_id: id, callback_query: { id: 'cb' + id, from, data: callback, message: { ...message, from: bot } } })
    } else updates.push({ update_id: id, message })
    wake?.()
    const end = performance.now() + 4000
    while (offset <= id && performance.now() < end) await sleep(5)
    assert.ok(offset > id, 'Bot did not consume ' + command)
    return sent.slice(first).filter(reply => reply.chat_id === chatId)
  }
  async function code(chat: number) {
    const replies = chat === group ? await send(chat, '/verbinden@ExampleBot', groupAdmin) : await send(chat, '/verbinden')
    const value = codePattern.exec(replies.map(r=>r.text).join('\n'))?.[0]
    assert.ok(value, 'Expected one-time pairing code')
    return value
  }
  return { telegramFetch, send, code, methods, sent }
}

function buttons(replies: Outgoing[]) {
  return replies.flatMap(r => r.reply_markup?.inline_keyboard.flat() || [])
}

async function setup(t: TestContext) {
  const mock = fakeTelegram()
  const options = { database: ':memory:', demo: true, adminKey, botKey, telegramFetch: mock.telegramFetch }
  const client = globalThis.fetch
  // Never send a real request, even if a future regression forgets to inject the transport.
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('External fetch disabled') })
  const server = createServer(options)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  function device() {
    let cookie = ''
    async function request(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
      const response = await client(base + path, { method, headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
      const login = response.headers.getSetCookie()[0]
      if (login) cookie = login.split(';')[0]
      return response
    }
    async function status(body?: object): Promise<TelegramStatus> {
      const res = await request('telegram', body)
      const data = await res.text()
      assert.equal(res.status, 200, data)
      assert.ok(!data.includes(botKey) && !data.includes(adminKey))
      return JSON.parse(data)
    }
    return { request, status }
  }
  const owner = device(), guest = device()
  assert.ok((await owner.request('auth/admin', { key: adminKey })).ok)
  async function player(playerId = 'demo-sarah') {
    const user = device()
    const { token } = await (await owner.request('auth/link', { playerId })).json()
    assert.ok((await user.request('auth/redeem', { token })).ok)
    return user
  }
  const state = async (): Promise<State> => (await guest.request('state')).json()
  const enable = async () => assert.equal((await owner.status({ action: 'enable' })).enabled, true)
  return { owner, guest, player, state, enable, ...mock }
}

test('Telegram starts disabled, owner controls polling and pairing codes are private, temporary and single-use', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { owner, guest, player, enable, methods, state, code } = await setup(t)
  const user = await player()
  const before = await state()
  const initial = await owner.status()
  assert.ok(initial.configured && !initial.enabled)
  assert.deepEqual(methods, [])
  assert.equal((await guest.request('telegram')).status, 403)
  for (const actor of [guest, user]) {
    for (const action of ['test', 'enable', 'disable']) assert.equal((await actor.request('telegram', { action })).status, 403)
  }
  await owner.status({ action: 'test' })
  assert.deepEqual(methods, ['getMe', 'getWebhookInfo'])
  await enable()
  const stale = await code(sarah)
  t.mock.timers.tick(300001)
  assert.ok(!(await user.request('telegram', { action: 'pair', kind: 'player', code: stale })).ok)
  const link = { action: 'pair', kind: 'player', code: await code(sarah), notify: false }
  const result = await user.status(link)
  assert.ok(result.personal && !result.personal.notify)
  assert.equal(result.links, undefined)
  assert.equal((await user.status({ action: 'notify', notify: true })).personal?.notify, true)
  assert.equal((await owner.status()).links?.[0].playerId, 'demo-sarah')
  assert.equal((await user.status({ action: 'unlink' })).personal, undefined)
  assert.ok(!(await user.request('telegram', link)).ok)
  assert.deepEqual(await state(), before)
  assert.equal((await owner.status({ action: 'disable' })).enabled, false)
})

test('Telegram groups require both administrators and are restricted to their selected tournament until bot removal', async t => {
  const { owner, player, enable, send, code, state } = await setup(t)
  const user = await player()
  const data = await state()
  data.tournaments.push({ id: 'another', name: 'Anderer Cup', date: '2026-01-01', kind: 'day', finished: false,
    players: ['demo-jonas', 'demo-lena'], rounds: [] })
  assert.ok((await owner.request('state', data, 'PUT')).ok)
  await enable()
  const denied = await send(group, '/verbinden@ExampleBot', sarah)
  assert.ok(!denied.some(r => codePattern.test(r.text)))
  assert.deepEqual(await send(group, '/verbinden@SomeOtherBot', groupAdmin), [])
  const pair = { action: 'pair', kind: 'group', code: await code(group), tournamentId: 'demo-cup', notify: false }
  assert.equal((await user.request('telegram', pair)).status, 403)
  const linked = await owner.status(pair)
  const item = linked.links?.find(l => l.kind === 'group')
  assert.ok(item)
  assert.equal(item.tournamentId, 'demo-cup')
  assert.equal((await user.status()).links, undefined)
  assert.ok(!(await user.request('telegram', { action: 'unlink', id: item.id })).ok)
  const before = await state()
  const replies = await send(group, '/tabelle@ExampleBot', sarah)
  assert.match(replies.map(r=>r.text).join(''), /Feierabend-Cup/)
  assert.ok(!JSON.stringify(replies).includes('Anderer Cup'))
  assert.ok(!buttons(replies).some(b=>/wechseln|Pause|Anmeldung|eintragen/.test(b.text)))
  for (const cmd of ['/turniere', '/anmeldung zu', '/pause', '/ergebnis 5:2']) {
    const reply = await send(group, cmd.replace(/^\/(\w+)/, '/$1@ExampleBot'), groupAdmin)
    assert.ok(!JSON.stringify(reply).includes('Anderer Cup'))
    assert.equal(buttons(reply).length, 0)
  }
  assert.deepEqual(await state(), before)
  await send(group, 'removed', groupAdmin)
  assert.equal((await owner.status()).links?.length ?? 0, 0)
  assert.ok(!(await send(group, '/tabelle@ExampleBot', sarah)).some(r=>r.text.includes('Feierabend-Cup')))
})

test('Telegram player and admin operations use separate web sessions and stop working after logout', async t => {
  const { owner, player, enable, code, send, state } = await setup(t)
  const user = await player()
  await enable()
  await owner.status({ action: 'pair', kind: 'admin', code: await code(admin) })
  await user.status({ action: 'pair', kind: 'player', code: await code(sarah), notify: false })
  await send(admin, '/anmeldung zu')
  assert.equal((await state()).tournaments[0].registration, false)
  await send(sarah, '/anmeldung auf')
  assert.equal((await state()).tournaments[0].registration, false)
  await send(admin, '/anmeldung auf')
  assert.equal((await state()).tournaments[0].registration, true)
  await send(sarah, '/pause')
  assert.deepEqual((await state()).tournaments[0].paused, ['demo-sarah'])
  await send(sarah, '/weiter')
  assert.equal((await state()).tournaments[0].paused?.length ?? 0, 0)
  const before = await state()
  assert.ok((await user.request('auth/logout', {})).ok)
  assert.ok((await owner.request('auth/logout', {})).ok)
  await send(sarah, '/pause')
  await send(admin, '/anmeldung zu')
  assert.deepEqual(await state(), before)
})

test('Telegram score confirmation is actor-bound, cancellable and cannot be submitted twice', async t => {
  const { owner, player, enable, code, send, methods, state } = await setup(t)
  const user = await player()
  await enable()
  await owner.status({ action: 'pair', kind: 'admin', code: await code(admin) })
  await user.status({ action: 'pair', kind: 'player', code: await code(sarah), notify: false })
  const before = await state()
  assert.equal(buttons(await send(sarah, '/ergebnis 5:5')).length, 0)
  const prompt = async () => {
    const choices = buttons(await send(sarah, '/ergebnis 5:2'))
    const save = choices.find(b=>b.text==='Speichern')
    const cancel = choices.find(b=>b.text==='Abbrechen')
    assert.ok(save && cancel)
    return { save: save.callback_data, cancel: cancel.callback_data }
  }
  const first = await prompt()
  await send(admin, '', admin, first.save)
  await send(sarah, '', sarah, first.cancel)
  await send(sarah, '', sarah, first.save)
  assert.deepEqual(await state(), before)
  const second = await prompt()
  await send(sarah, '', sarah, second.save)
  const scored = await state()
  assert.deepEqual(scored.tournaments[0].rounds.at(-1)?.matches.at(-1)?.score, [5, 2])
  await send(sarah, '', sarah, second.save)
  assert.deepEqual(await state(), scored)
  assert.ok(methods.includes('answerCallbackQuery'))
})

test('Telegram rechecks delegated scoring rights and live counter revision on confirmation', async t => {
  const { owner, player, enable, code, send, state } = await setup(t)
  const playerId = 'demo-jonas'
  const user = await player(playerId)
  await enable()
  await user.status({ action: 'pair', kind: 'player', code: await code(jonas) })
  const before = await state()
  const prompt = async () => buttons(await send(jonas, '/ergebnis 5:1')).find(b => b.text === 'Speichern')
  const grant = async (allow: boolean) => {
    const permissions = allow ? ['scoreGames'] : []
    const previous = allow ? [] : ['scoreGames']
    assert.ok((await owner.request('auth/permissions', { playerId, permissions, previous })).ok)
  }
  assert.equal(await prompt(), undefined)
  await grant(true)
  const first = await prompt()
  assert.ok(first)
  await grant(false)
  await send(jonas, '', jonas, first.callback_data)
  assert.deepEqual(await state(), before)
  await grant(true)
  const second = await prompt()
  assert.ok(second)
  const { revision, matchId } = await (await owner.request('live/demo-cup')).json()
  assert.ok((await owner.request('live/demo-cup', { revision, matchId, action: 'a' })).ok)
  await send(jonas, '', jonas, second.callback_data)
  assert.deepEqual(await state(), before)
  assert.deepEqual((await (await owner.request('live/demo-cup')).json()).goals, ['a'])
})

test('Web scores notify subscribed groups and only the players whose turn starts', async t => {
  const { owner, player, state, enable, code, sent } = await setup(t)
  const data = await state()
  const round = data.tournaments[0].rounds.at(-1)!
  const current = round.matches.at(-1)!
  const next = { id: 'later', a: ['demo-jonas'], b: ['demo-lena'], score: null }
  round.sequential = true
  round.matches.push(next)
  assert.ok((await owner.request('state', data, 'PUT')).ok)
  await enable()
  const linked = await owner.status({ action: 'pair', kind: 'group', code: await code(group), tournamentId: 'demo-cup', notify: true })
  const id = linked.links?.find(l => l.kind === 'group')?.id
  assert.ok(id)
  for (const [chat, playerId] of [[jonas, 'demo-jonas'], [sarah, 'demo-sarah']] as const) {
    const user = await player(playerId)
    await user.status({ action: 'pair', kind: 'player', code: await code(chat), notify: true })
  }
  sent.length = 0
  const score = async (match: typeof current) => {
    const response = await owner.request('score', { tournamentId: 'demo-cup', match, score: [5, 1] }, 'PATCH')
    assert.ok(response.ok, await response.text())
  }
  await score(current)
  assert.deepEqual(sent.map(r => r.chat_id).sort((a, b) => a - b), [group, jonas])
  assert.match(sent.find(r => r.chat_id === group)!.text, /5:1/)
  assert.match(sent.find(r => r.chat_id === jonas)!.text, /Jonas/)
  await owner.status({ action: 'notify', id, notify: false })
  sent.length = 0
  await score(next)
  assert.deepEqual(sent, [])
})
