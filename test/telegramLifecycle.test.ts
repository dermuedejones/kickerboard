import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { seed } from '../src/seed.ts'
import { createTelegram } from '../src/telegramBot.ts'

for (const change of ['bot identity', 'admin key']) {
  test('Telegram resumes linked sessions and polling after restart, then clears both on a changed ' + change, async t => {
    const db = new DatabaseSync(':memory:')
    db.exec("CREATE TABLE auth_sessions(sid TEXT PRIMARY KEY, expires INTEGER); INSERT INTO auth_sessions VALUES('owner', 9999999999999)")
    const lookup = (sid: string) => sid === 'owner' ? { admin: true, playerId: null, pending: null, requests: [] } : undefined
    const game = { snapshot: seed, live: () => assert.fail(), apply: () => assert.fail() }
    const methods: string[] = [], offsets: number[] = []
    let code: string | undefined
    function boot(id = 1234, adminKey = 'test-owner') {
      const request: typeof fetch = async (input, init) => {
        const method = input.toString().split('/').at(-1)!
        methods.push(method)
        const body = JSON.parse(String(init?.body))
        const ok = (result: unknown) => Response.json({ ok: true, result })
        if (method === 'getMe') return ok({ id, is_bot: true, username: 'ExampleBot' })
        if (method === 'getWebhookInfo') return ok({ url: '' })
        if (method === 'getUpdates') {
          offsets.push(body.offset)
          return ok(body.offset ? [] : [{ update_id: 50, message: {
            date: Math.floor(Date.now() / 1000), message_id: 1, chat: { id: 7, type: 'private' },
            from: { id: 7, first_name: 'Bea' }, text: '/verbinden',
          } }])
        }
        if (method === 'sendMessage') {
          code = body.text.match(/^[A-Z0-9]{10}$/m)?.[0]
          return ok({ message_id: 2 })
        }
        assert.fail('Unexpected Telegram request')
      }
      return createTelegram(db, adminKey, id + ':test', request, lookup, game)
    }

    let bot = boot()
    t.after(() => { bot.close(); db.close() })
    await bot.start()
    assert.equal((await bot.settings('owner')).enabled, false)
    assert.equal(methods.length, 0)
    await bot.settings('owner', { action: 'enable' })
    await setImmediate()
    assert.ok(code)
    const linked = await bot.settings('owner', { action: 'pair', kind: 'admin', code })
    assert.equal(linked.links?.length, 1)
    bot.close()

    offsets.length = 0
    bot = boot()
    await bot.start()
    const resumed = await bot.settings('owner')
    assert.ok(resumed.enabled && resumed.online)
    assert.deepEqual(resumed.links, linked.links)
    assert.deepEqual(offsets, [51])
    bot.close()

    methods.length = 0
    bot = change === 'bot identity' ? boot(5678) : boot(1234, 'new-owner')
    await bot.start()
    const reset = await bot.settings('owner')
    assert.ok(!reset.enabled && !reset.online)
    assert.deepEqual(reset.links, [])
    assert.ok(!methods.includes('getUpdates'))
  })
}
