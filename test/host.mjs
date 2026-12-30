// Run with `node test/host.mjs`. No physical camera, FFmpeg or persistent database is used.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const picture = page => page.locator('.camera-stage img')
async function loaded(page) {
  await picture(page).waitFor({state:'visible'})
  await page.waitForFunction(() => document.querySelector('.camera-stage img')?.naturalWidth > 0)
}

const root = 'scratch/host-dist'
test.before(async () => {
  await build({ build: { outDir: root }, logLevel: 'error' })
})

test('A private host preview closes on tab change, a published feed outlives the admin browser',
  t => exerciseCamera(t))
test('The main admin can preview and broadcast the server camera over HTTP at kickerboard.local',
  t => exerciseCamera(t, 'kickerboard.local'))

async function exerciseCamera(t, httpHostname) {
  const frames = ['anna', 'jonas'].map(name => readFileSync('public/images/' + name + '.jpg'))
  const opened = []
  let probes = 0
  let stopped = 0
  let sent = 0
  const cameraSource = {
    async list() {
      probes++
      return [{ id: 'built-in', name: 'Laptop' }, { id: 'table', name: 'USB-Kamera' }]
    },
    capture(device, onFrame) {
      opened.push(device.id)
      const timer = setInterval(() => onFrame(frames[sent++ % frames.length]), 125)
      return () => { clearInterval(timer); stopped++ }
    },
  }
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey, cameraSource })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://' + (httpHostname || '127.0.0.1') + ':' + server.address().port
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: httpHostname ? ['--no-proxy-server', '--host-resolver-rules=MAP ' + httpHostname + ' 127.0.0.1, MAP * ~NOTFOUND'] : [],
  })
  t.after(() => browser.close())
  const errors = []
  async function visit(admin = false) {
    const page = await browser.newPage(admin ? { viewport: { width: 1366, height: 768 } } :
      { isMobile: true, hasTouch: true, viewport: { width: 375, height: 812 } })
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
    page.on('request', r => {
      if (r.url().endsWith('/api/camera/demo-cup') && ['PUT', 'POST'].includes(r.method()))
        errors.push('Unexpected browser camera upload')
    })
    await page.goto(admin ? url + '/#admin/' + adminKey : url).catch(() => assert.fail('Navigation failed at ' + url))
    await button(page, 'Tischkamera').click()
    return page
  }

  const guest = await visit()
  const admin = await visit(true)
  if (httpHostname) {
    assert.equal(await admin.evaluate(() => window.isSecureContext), false)
    assert.equal(await admin.evaluate(() => !!navigator.mediaDevices?.getUserMedia), false)
  }
  assert.equal(await button(guest, 'Server-PC').count(), 0)
  if (!httpHostname) await button(admin, 'Server-PC').click()
  await button(admin, 'Kameras suchen').waitFor()
  assert.equal(await button(admin, 'Server-PC').getAttribute('aria-pressed'), 'true')
  assert.equal(probes, 0)
  await button(admin, 'Kameras suchen').click()
  await admin.getByLabel('Server-Kamera').selectOption({ label: 'USB-Kamera' })
  assert.equal(probes, 1)
  assert.deepEqual(opened, [])

  async function privatePreview() {
    await button(admin, 'Vorschau starten').click()
    await loaded(admin)
    await admin.getByText('Vorschau', { exact: true }).waitFor()
    assert.ok(await picture(admin).isVisible())
    assert.equal(await guest.evaluate(async () => (await fetch('/api/camera/demo-cup')).status), 204)
    assert.equal(await admin.evaluate(async () => (await fetch('/api/camera/demo-cup?public=1')).status), 204)
    assert.equal(await picture(guest).getAttribute('src'), null)
  }
  await privatePreview()
  const released = admin.waitForResponse(r => r.url().endsWith('/host') &&
    r.request().method() === 'POST' && r.request().postDataJSON().action === 'stop')
  await button(admin, 'Spielplan').click()
  await released
  assert.equal(stopped, 1)
  await button(admin, 'Tischkamera').click()
  await privatePreview()
  assert.deepEqual(opened, ['table', 'table'])
  await button(admin, 'Live übertragen').click()
  await loaded(guest)
  assert.ok(await picture(guest).isVisible())
  await admin.context().close()

  // Wait for fresh frames captured after the administrator has disconnected.
  const before = sent
  const previous = await picture(guest).getAttribute('src')
  await guest.waitForResponse(r => r.url().endsWith('/api/camera/demo-cup') && r.status() === 200 && sent > before)
  await guest.waitForFunction(src => {
    const img = document.querySelector('.camera-stage img')
    return img?.naturalWidth && img.src !== src
  }, previous)
  assert.ok(sent > before)
  assert.equal(stopped, 1)
  const returning = await visit(true)
  await loaded(returning)
  if (httpHostname) assert.equal(await button(returning, 'Mikrofone suchen').count(), 0)
  await button(returning, 'Übertragung beenden').click()
  await guest.getByText('Keine Liveübertragung').waitFor()
  assert.equal(await picture(guest).getAttribute('src'), null)
  assert.equal(stopped, 2)
  assert.deepEqual(errors, [])
}
