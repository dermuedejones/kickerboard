// node test/lan.mjs — Linux Chromium, NSS certutil and an active private IPv4 interface.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import https from 'node:https'
import { networkInterfaces } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { generateVAPIDKeys } from 'web-push'
import { createServer } from '../server.ts'
import { localHttps } from '../src/localHttps.ts'

// Use the browser's real certificate verification and cookie jar for every request.
const api = (page, path, body, method = body ? 'POST' : 'GET') =>
  page.evaluate(async ({ path, method, body }) => {
    const response = await fetch('/api/' + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(method + ' ' + path + ' failed with ' + response.status)
    return response.json()
  }, { path, method, body })

test('LAN IPv4 HTTPS with the local CA supports secure sessions, a real service worker and turn notifications', async t => {
  const executablePath = process.env.CHROMIUM || '/usr/bin/chromium'
  if (process.platform !== 'linux' || !existsSync(executablePath)
    || !process.env.PATH?.split(':').some(folder => existsSync(join(folder, 'certutil')))) {
    return t.skip('Requires Linux Chromium and NSS certutil')
  }
  let ip
  try {
    ip = Object.values(networkInterfaces()).flat().find(net => net?.family === 'IPv4' && !net.internal
      && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address))?.address
  } catch { return t.skip('Cannot read LAN interfaces in this environment') }
  if (!ip) return t.skip('No active private IPv4 LAN address')

  await mkdir('scratch', { recursive: true })
  const dir = await mkdtemp(resolve('scratch/lan-'))
  let server, browser
  t.after(async () => {
    await browser?.close()
    if (server?.listening) await server[Symbol.asyncDispose]()
    await rm(dir, { recursive: true, force: true })
  })
  const root = join(dir, 'dist')
  await build({ build: { outDir: root }, logLevel: 'error' })
  const tls = localHttps({ args: ['--https'], env: {}, dir: join(dir, 'tls'), addresses: [ip] })
  assert.equal(tls.host, ip)
  const home = join(dir, 'home')
  const nss = join(home, '.pki', 'nssdb')
  await mkdir(nss, { recursive: true })
  // Both tools use a disposable HOME. Explicit -d prevents any default trust store writes.
  const env = { HOME: home, PATH: process.env.PATH, TMPDIR: dir }
  const certutil = (...args) => execFileSync('certutil', ['-d', 'sql:' + nss, ...args], { env })
  certutil('-N', '--empty-password')
  certutil('-A', '-n', 'Kickerboard test CA', '-t', 'C,,', '-i', tls.rootPath)

  const sent = []
  const pushSender = async (target, payload) => sent.push({ endpoint: target.endpoint, ...JSON.parse(payload) })
  const network = t.mock.method(https, 'request', () => { throw new Error('Unexpected push network request') })
  const adminKey = randomUUID()
  server = createServer({ database: ':memory:', demo: true, root, tls, adminKey, pushSender })
  server.on('connection', socket => { if (socket.remoteAddress !== ip) socket.destroy() })
  server.listen(0, ip)
  await once(server, 'listening')
  const origin = 'https://' + ip + ':' + server.address().port
  browser = await chromium.launch({
    executablePath, env, args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ' + ip],
  })
  const admin = await browser.newPage()
  const player = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  player.setDefaultTimeout(10000)
  // Use the normal login flow so a parallel first guest request cannot replace the admin cookie.
  await admin.goto(origin + '/#admin/' + adminKey)
  await admin.getByRole('button', { name: 'Neues Turnier', exact: true }).waitFor()
  assert.deepEqual((await api(admin, 'network')).origins, [origin])
  assert.equal(await admin.evaluate(async () => (await fetch('/api/push/test', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:'{}',
  })).status), 403)
  await player.context().grantPermissions(['notifications'], { origin })
  const endpoint = 'https://fcm.googleapis.com/fcm/send/mock-lan-only'
  // Only stub the provider. Chromium still validates the origin and loads /sw.js itself.
  await player.addInitScript(sub => {
    let active = null
    PushManager.prototype.getSubscription = async () => active
    PushManager.prototype.subscribe = async options => {
      if (Notification.permission !== 'granted' || !options?.userVisibleOnly || !options.applicationServerKey) {
        throw new Error('Missing notification permission or VAPID key')
      }
      return active = { ...sub, options, toJSON: () => sub }
    }
  }, { endpoint, keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') } })
  await player.goto(origin)
  await player.locator('.cup-head').waitFor()
  assert.equal(await player.evaluate(() => window.isSecureContext), true)
  const tournamentId = 'demo-cup'
  await api(player, 'player/register', { tournamentId, name: 'Greta LAN', nickname: '', image: '' })
  await player.reload()
  const { playerId } = (await api(player, 'session')).session
  assert.ok(playerId)
  assert.ok((await player.context().cookies(origin)).some(c => c.name === 'kicker_session' && c.secure && c.httpOnly))
  const cdp = await player.context().newCDPSession(player)
  let registrationId
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    for (const item of registrations) if (item.scopeURL === origin + '/') registrationId = item.registrationId
  })
  await cdp.send('ServiceWorker.enable')
  const button = name => player.getByRole('button', { name, exact: true })
  await button('Weitere Optionen').tap()
  await button('Benachrichtigungen').tap()
  await button('Push aktivieren').tap()
  await button('Push deaktivieren').waitFor()
  assert.equal((await api(player, 'push')).subscribed, true)
  assert.equal(await player.evaluate(async () => (await navigator.serviceWorker.ready).active.scriptURL), origin + '/sw.js')
  await button('Push testen').tap()
  await player.getByText(/Push-Dienst hat den Test angenommen/).waitFor()
  await button('Testbestätigung schließen').tap()
  assert.ok(await button('Push deaktivieren').isVisible())
  assert.ok(await player.locator('.push-success').isHidden())
  assert.equal(sent.length, 1)
  const { endpoint: destination, ...notice } = sent.shift()
  assert.equal(destination, endpoint)
  assert.deepEqual(notice, { type:'test', title:'Kickerboard', body:'Push funktioniert auf diesem Gerät.' })
  // Simulate the incoming provider event and verify the actual browser notification.
  assert.ok(registrationId)
  await cdp.send('ServiceWorker.deliverPushMessage', { registrationId, origin, data:JSON.stringify(notice) })
  await player.waitForFunction(async () =>
    (await (await navigator.serviceWorker.ready).getNotifications({ tag:'kickerboard-push-test' })).length > 0)
  const shown = await player.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready
    const [notification] = await worker.getNotifications({ tag:'kickerboard-push-test' })
    const actions = notification.actions?.map(({action,title})=>({action,title})) ?? []
    notification.close()
    return { title:notification.title, body:notification.body, type:notification.data.type, actions }
  })
  const supportsActions = await player.evaluate(() => Notification.maxActions > 0)
  assert.deepEqual(shown, { ...notice, actions: supportsActions ? [{ action:'dismiss', title:'Schließen' }] : [] })
  await button('Push testen').tap()
  await player.getByText(/warte 15 Sekunden/).waitFor()
  assert.equal(sent.length, 0)
  await player.keyboard.press('Escape')

  const state = await api(admin, 'state')
  const cup = state.tournaments.find(tournament => tournament.id === tournamentId)
  const matchId = 'lan-game'
  cup.rounds = [{ id: 'lan-round', date: cup.date, matches: [{ id: matchId, a: [playerId], b: [cup.players[0]], score: null }] }]
  await api(admin, 'state', state, 'PUT')
  await player.getByText('Du bist dran!', { exact: true }).first().waitFor()
  assert.deepEqual(sent.map(({ endpoint, tournamentId, matchId, playerId }) =>
    ({ endpoint, tournamentId, matchId, playerId })), [{ endpoint, tournamentId, matchId, playerId }])
  assert.equal(network.mock.callCount(), 0)
})
