// Run with `node test/alerts.mjs`. Real localhost service worker, simulated push service.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import https from 'node:https'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { generateVAPIDKeys } from 'web-push'
import { createServer } from '../server.ts'

test('A player can enable turn notifications in their profile and unsubscribe before the next game', async t => {
  const root = 'scratch/alerts-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const sent = []
  const pushSender = async (target, payload, options) => {
    sent.push({ endpoint: target.endpoint, message: JSON.parse(payload), publicKey: options.vapidDetails.publicKey })
  }
  // Fail closed even if the server accidentally stops using the injected sender.
  const network = t.mock.method(https, 'request', () => { throw new Error('Unexpected HTTPS request') })
  const server = createServer({ database: ':memory:', demo: true, root, adminKey, pushSender })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const admin = (await browser.newContext({ baseURL })).request
  assert.ok((await admin.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const page = await browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/mock-only', expirationTime: null,
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
  }
  await page.addInitScript(sub => {
    class MockNotification {
      static permission = 'default'
      static async requestPermission() { return MockNotification.permission = 'granted' }
    }
    let active = null
    class MockPushManager {
      async getSubscription() { return active }
      async subscribe(options) {
        if (MockNotification.permission !== 'granted' || !options?.userVisibleOnly || !options.applicationServerKey) {
          throw new Error('Missing permission, userVisibleOnly or VAPID key')
        }
        active = {
          ...sub, options, toJSON: () => sub,
          async unsubscribe() { active = null; return true },
        }
        return active
      }
    }
    const manager = new MockPushManager()
    Object.defineProperty(window, 'Notification', { value: MockNotification })
    Object.defineProperty(window, 'PushManager', { value: MockPushManager })
    Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => manager })
  }, subscription)

  const tournamentId = 'demo-cup'
  const data = { tournamentId, name: 'Greta Test', nickname: '', image: '' }
  assert.ok((await page.request.post('/api/player/register', { data })).ok())
  const { playerId } = (await (await page.request.get('/api/session')).json()).session
  assert.ok(playerId)
  const status = async () => (await page.request.get('/api/push')).json()
  const { publicKey, subscribed } = await status()
  assert.equal(subscribed, false)
  await page.goto('/')
  await button('Spielermenü').tap()
  await button('Mein Profil').tap()
  await button('Push aktivieren').tap()
  await button('Push deaktivieren').waitFor()
  assert.equal((await status()).subscribed, true)
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated')
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).active.scriptURL), baseURL + '/sw.js')
  const browserKey = await page.evaluate(async () => {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription()
    return Array.from(new Uint8Array(sub.options.applicationServerKey))
  })
  assert.deepEqual(browserKey, [...Buffer.from(publicKey, 'base64url')])
  await page.keyboard.press('Escape')

  const state = await (await admin.get('/api/state')).json()
  const cup = state.tournaments.find(tournament => tournament.id === tournamentId)
  const [a, b] = cup.players
  const matches = [[playerId, a], [a, b], [b, playerId]].map(([left, right], i) => ({
    id: 'turn-' + i, a: [left], b: [right], score: null,
  }))
  cup.rounds = [{ id: 'turns', date: cup.date, sequential: true, matches }]
  assert.ok((await admin.put('/api/state', { data: state })).ok())
  const turn = page.getByText('Du bist dran!', { exact: true }).first()
  await turn.waitFor()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].endpoint, subscription.endpoint)
  assert.equal(sent[0].publicKey, publicKey)
  assert.equal(sent[0].message.playerId, playerId)
  assert.equal(sent[0].message.tournamentId, tournamentId)
  assert.equal(sent[0].message.matchId, matches[0].id)

  await button('Spielermenü').tap()
  await button('Mein Profil').tap()
  await button('Push deaktivieren').tap()
  await button('Push aktivieren').waitFor()
  assert.equal((await status()).subscribed, false)
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).pushManager.getSubscription()), null)
  await page.keyboard.press('Escape')
  for (const match of matches.slice(0, 2)) {
    const result = await admin.patch('/api/score', { data: { tournamentId, match, score: [5, 2] } })
    assert.ok(result.ok())
    // The in-app call still follows the queue after system notifications are disabled.
    await turn.waitFor({ state: match === matches[0] ? 'hidden' : 'visible' })
  }
  await page.locator('.match-card .scored').nth(1).waitFor()
  await button('Spiel 3 – Ergebnis eintragen').waitFor()
  assert.equal(sent.length, 1, 'No notification for the next turn after opting out')
  assert.equal(network.mock.callCount(), 0)
})
