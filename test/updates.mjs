// Both update endpoints are intercepted. No external service or installed copy is used.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import pkg from '../package.json' with { type: 'json' }
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const current = pkg.version
const newer = (Number(current.split('.')[0]) + 1) + '.0.0'
const zip = Buffer.concat([Buffer.from('PK\x05\x06'), Buffer.alloc(18)])

test('only the owner can check for updates and download a release from settings', async t => {
  const root = 'scratch/updates-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const owner = await browser.newPage({ viewport: { width: 1360, height: 900 }, hasTouch: true })
  const deputy = await browser.newPage()
  const requests = []
  const unexpected = []
  let release = { status: 503, json: { error: 'GitHub ist gerade nicht erreichbar.' } }
  let download = { contentType: 'application/zip', body: zip }
  for (const page of [owner, deputy]) {
    page.setDefaultTimeout(9000)
    page.on('pageerror', e => unexpected.push(e.message))
    await page.route('**/*', route => {
      const request = route.request()
      const target = new URL(request.url())
      if (target.origin !== url) {
        unexpected.push(target.origin)
        return route.abort()
      }
      if (!target.pathname.startsWith('/api/updates')) return route.continue()
      requests.push(request.method() + ' ' + target.pathname + target.search)
      return route.fulfill(target.pathname === '/api/updates' ? release : download)
    })
  }
  await owner.goto(url + '/#admin/' + adminKey)
  await button(owner, 'Einstellungen').click()
  const panel = owner.getByRole('region', { name: 'Kickerboard-Updates' })
  const check = button(panel, 'Nach Updates suchen')
  const save = button(panel, 'Kickerboard.zip herunterladen')
  const fits = async () => assert.ok(await panel.evaluate(el =>
    [el, el.closest('dialog'), document.documentElement].every(node => node.scrollWidth <= node.clientWidth)))
  await panel.getByText('Installiert · Version ' + current).waitFor()
  assert.equal(await panel.getByRole('link', { name: 'Versionen auf GitHub' }).getAttribute('href'),
    'https://github.com/dermuedejones/kickerboard/releases')
  await fits()
  // Even the application's normal session refresh must not initiate an update check.
  await owner.waitForResponse(r => r.url() === url + '/api/session')
  assert.deepEqual(requests, [])
  await check.click()
  await panel.getByRole('alert').filter({ hasText: release.json.error }).waitFor()
  assert.ok(await save.isHidden())

  release = { json: { current, latest: null, available: false } }
  await check.click()
  await panel.getByText(/noch keine Version veröffentlicht/).waitFor()
  assert.ok(await panel.getByRole('alert').isHidden())
  assert.ok(await save.isHidden())
  release = { json: { current, latest: '0.0.1', available: false } }
  await check.click()
  await panel.getByText(/neuer als die letzte Veröffentlichung/).waitFor()
  assert.ok(await save.isHidden())
  assert.equal(await check.textContent(), 'Nach Updates suchen')

  async function checkZip(version) {
    const pending = owner.waitForEvent('download')
    await save.tap()
    const file = await pending
    assert.equal(file.suggestedFilename(), 'Kickerboard.zip')
    assert.deepEqual(await readFile(await file.path()), zip)
    assert.equal(requests.at(-1), 'GET /api/updates/download?version=' + version)
    await panel.getByText('Download von Version ' + version + ' gestartet.', { exact: false }).waitFor()
    await panel.getByText(/Auf dem Server-PC Kickerboard stoppen/).waitFor()
    await panel.getByText('Installiert · Version ' + current).waitFor()
    await fits()
  }
  release = { json: { current, latest: current, available: false } }
  await check.click()
  await panel.getByText(/auf dem neuesten Stand/).waitFor()
  await checkZip(current)

  await owner.setViewportSize({ width: 320, height: 660 })
  release = { json: { current, latest: newer, available: true } }
  await check.tap()
  await panel.getByText('Version ' + newer + ' ist verfügbar.').waitFor()
  assert.ok(await panel.getByText(/Download von Version/).isHidden())
  await fits()
  download = { status: 502, json: { error: 'Die ZIP-Datei konnte nicht überprüft werden.' } }
  await save.tap()
  await panel.getByRole('alert').filter({ hasText: download.json.error }).waitFor()
  await fits()
  download = { contentType: 'application/zip', body: zip }
  await checkZip(newer)
  assert.ok(await panel.getByRole('alert').isHidden())
  await owner.keyboard.press('Escape')
  await button(owner, 'Einstellungen').tap()
  await check.waitFor()
  assert.ok(await save.isHidden())

  // A real, delegated admin has access to Elo settings but cannot update the server.
  for (const [invite, redeem] of [['link','redeem'], ['admin-link','redeem-admin']]) {
    const response = await owner.request.post(url + '/api/auth/' + invite, { data: { playerId: 'demo-jonas' } })
    assert.ok(response.ok())
    assert.ok((await deputy.request.post(url + '/api/auth/' + redeem, { data: await response.json() })).ok())
  }
  await deputy.goto(url)
  await button(deputy, 'Einstellungen').click()
  await deputy.getByRole('heading', { name: 'Elo-Berechnung' }).waitFor()
  assert.ok(await button(deputy, 'Nach Updates suchen').isHidden())
  assert.ok(await deputy.getByRole('region', { name: 'Kickerboard-Updates' }).isHidden())
  assert.equal(requests.filter(path => path === 'GET /api/updates').length, 5)
  assert.equal(requests.length, 8)
  assert.deepEqual(unexpected, [])
})
