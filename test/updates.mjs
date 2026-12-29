// All update endpoints are intercepted. No external service or installed copy is used.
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

test('only the owner can check, download or install updates and track the restart', async t => {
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
  const checks = []
  let enabled = true
  const installs = []
  const unexpected = []
  let release = { status: 503, json: { error: 'GitHub ist gerade nicht erreichbar.' } }
  let download = { contentType: 'application/zip', body: zip }
  let install = { status: 409, json: { error: 'Die Veröffentlichung hat sich geändert.' } }
  let status = { current, target: newer, phase: 'preparing' }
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
      if (target.pathname === '/api/updates/polling') {
        if (page !== owner) unexpected.push('Deputy requested update checks')
        checks.push(request.method() + target.search)
        if (request.method() === 'POST') enabled = request.postDataJSON().enabled
        const available = !!(enabled && target.search)
        return route.fulfill({ json:{ enabled, available, latest:available ? newer : null } })
      }
      requests.push(request.method() + ' ' + target.pathname + target.search)
      if (target.pathname === '/api/updates/install') {
        installs.push(request.postDataJSON())
        return install ? route.fulfill(install) : route.abort()
      }
      if (target.pathname === '/api/updates/status') return status ? route.fulfill({ json: status }) : route.abort()
      return route.fulfill(target.pathname === '/api/updates' ? release : download)
    })
  }
  await owner.goto(url + '/#admin/' + adminKey)
  const dot = owner.locator('.manage .update-dot')
  await dot.waitFor()
  assert.match(await button(owner, 'Einstellungen').getAttribute('title'), /Update auf Version/)
  await button(owner, 'Einstellungen').click()
  const panel = owner.getByRole('region', { name: 'Kickerboard-Updates' })
  const check = button(panel, 'Nach Updates suchen')
  const save = button(panel, 'Kickerboard.zip herunterladen')
  const automatic = button(panel, 'Automatisch aktualisieren')
  const confirm = button(panel, 'Jetzt installieren')
  const fits = async () => assert.ok(await panel.evaluate(el =>
    [el, el.closest('dialog'), document.documentElement].every(node => node.scrollWidth <= node.clientWidth)))
  await panel.getByText('Installiert · Version ' + current).waitFor()
  assert.equal(await panel.getByRole('link', { name: 'Versionen auf GitHub' }).getAttribute('href'),
    'https://github.com/dermuedejones/kickerboard/releases')
  await fits()
  const polling = panel.getByRole('checkbox', { name:'Automatisch nach Updates suchen' })
  assert.ok(await polling.isChecked())
  await polling.uncheck()
  await dot.waitFor({ state:'detached' })
  assert.equal(enabled,false)
  await owner.reload()
  await button(owner, 'Einstellungen').click()
  await polling.waitFor()
  assert.equal(await polling.isChecked(),false)
  // Neither session refreshes nor reloads initiate a check when disabled.
  await owner.waitForResponse(r => r.url() === url + '/api/session')
  assert.deepEqual(checks,['GET','GET?check=1','POST','GET'])
  await polling.check()
  await dot.waitFor()
  assert.deepEqual(checks.slice(-2),['POST','GET?check=1'])
  assert.deepEqual(requests, [])
  await check.click()
  await panel.getByRole('alert').filter({ hasText: release.json.error }).waitFor()
  assert.ok(await save.isHidden())

  release = { json: { current, latest: null, available: false } }
  await check.click()
  await panel.getByText(/noch keine Version veröffentlicht/).waitFor()
  await dot.waitFor({ state:'detached' })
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
  await polling.uncheck()
  release = { json: { current, latest: newer, available: true } }
  await check.tap()
  await panel.getByText('Version ' + newer + ' ist verfügbar.').waitFor()
  await dot.waitFor()
  assert.equal(enabled,false)
  assert.deepEqual(checks.slice(-1),['POST'])
  assert.ok(await automatic.isHidden())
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
  await deputy.getByRole('heading', { name: 'Gesamtwertung' }).waitFor()
  assert.ok(await button(deputy, 'Nach Updates suchen').isHidden())
  assert.ok(await deputy.getByRole('region', { name: 'Kickerboard-Updates' }).isHidden())
  assert.equal(requests.filter(path => path === 'GET /api/updates').length, 5)
  assert.equal(requests.length, 8)

  // Server-assisted updates are opt-in. The manual download stays available.
  release = { json: { current, latest: newer, available: true, installable: true } }
  await check.tap()
  await automatic.waitFor()
  assert.ok(await save.isVisible())
  await fits()
  await automatic.tap()
  const prompt = panel.getByRole('group', { name: 'Update bestätigen' })
  assert.match(await prompt.innerText(), /data[\s\S]*\.env[\s\S]*backups\//)
  assert.match(await prompt.innerText(), /startet automatisch neu[\s\S]*wiederhergestellt/)
  await fits()
  await button(prompt, 'Abbrechen').tap()
  await automatic.waitFor()
  assert.deepEqual(installs, [])

  await automatic.tap()
  await confirm.tap()
  await panel.getByRole('alert').filter({ hasText: install.json.error }).waitFor()
  assert.deepEqual(installs, [{ version: newer, confirm: true }])
  assert.equal(requests.at(-1), 'POST /api/updates/install')

  // Closing settings and reloading the old app during preparation should only
  // resume local polling. Neither operation should start another installation.
  const backup = 'backups/Kickerboard-2026-03-16T18-54-55-012Z'
  install = { status: 202, json: { version: newer } }
  await automatic.tap()
  const firstPoll = owner.waitForResponse(r => r.url() === url + '/api/updates/status')
  await confirm.tap()
  await firstPoll
  await panel.getByText(/wird vorbereitet/).waitFor()
  await owner.keyboard.press('Escape')
  status = { current, target: newer, phase: 'restarting', backup }
  await button(owner, 'Einstellungen').tap()
  await panel.getByText(/Server startet neu/).waitFor()
  await panel.getByText(backup, { exact: true }).waitFor()
  await fits()
  await owner.reload()
  status = { ...status, phase: 'rollback', error: 'Der Start ist fehlgeschlagen.' }
  await button(owner, 'Einstellungen').tap()
  const issue = panel.getByRole('alert')
  await issue.filter({ hasText: status.error }).waitFor()
  assert.match(await issue.innerText(), /wiederhergestellt/)
  await panel.getByText(backup, { exact: true }).waitFor()
  assert.equal(installs.length, 2)
  assert.equal(requests.filter(path => path === 'GET /api/updates').length, 6)
  await fits()

  // A lost response can also leave a failed installation to be diagnosed.
  await check.tap()
  await automatic.tap()
  install = null
  status = { current, target: newer, phase: 'failed', error: 'Zu wenig Speicherplatz.' }
  await confirm.tap()
  await issue.filter({ hasText: status.error }).waitFor()
  assert.match(await issue.innerText(), /Server-PC/)
  assert.ok(await save.isVisible())

  // The restarting server can close both the POST and early status requests.
  await automatic.tap()
  status = null
  await confirm.tap()
  await panel.getByText(/Verbindung unterbrochen/).waitFor()
  assert.ok(await automatic.isHidden())
  status = { current: newer, target: newer, phase: 'updated', backup }
  await panel.getByText('Version ' + newer + ' ist installiert.', { exact: false }).waitFor()
  await panel.getByText(backup, { exact: true }).waitFor()
  await fits()
  const completed = requests.length
  await owner.waitForEvent('load')
  await button(owner, 'Einstellungen').tap()
  await check.waitFor()
  await owner.waitForResponse(r => r.url() === url + '/api/session')
  assert.deepEqual(installs, Array(4).fill({ version: newer, confirm: true }))
  assert.equal(requests.length, completed)
  assert.equal(requests.filter(path => path === 'GET /api/updates').length, 7)
  assert.equal(requests.at(-1), 'GET /api/updates/status')
  assert.deepEqual(unexpected, [])
})
