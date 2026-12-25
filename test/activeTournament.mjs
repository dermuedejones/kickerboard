import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('Turniere returns to the last tournament from players and all-time rankings on each device', async t => {
  const root = 'scratch/active-tournament-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const desktopSession = await browser.newContext({ baseURL })
  const desktop = await desktopSession.newPage()
  const phone = await browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 320, height: 568 } })
  const api = desktop.request
  assert.ok((await api.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const data = await (await api.get('/api/state')).json()
  data.tournaments = ['Frühlingscup', 'Sommercup', 'Herbstcup'].map((name, i) => ({
    id: 'cup-' + i, name, date: '2026-03-16', kind: 'day', finished: false, players: [], rounds: [],
  }))
  assert.ok((await api.put('/api/state', { data })).ok())
  const [first, second, third] = data.tournaments

  const heading = (page, name) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
  async function follow(page, name, destination = name) {
    const link = page.getByRole('link', { name })
    if (page === phone) await link.tap()
    else await link.click()
    await heading(page, destination)
  }
  for (const page of [desktop, phone]) {
    page.setDefaultTimeout(10000)
    await page.goto('/')
    await heading(page, first.name)
    await follow(page, 'Turniere')
    await follow(page, second.name)
    await follow(page, 'Spieler')
    await follow(page, 'Turniere', second.name)
    await follow(page, 'Ranglisten')
    await page.getByText('Ewige Rangliste', { exact: true }).waitFor()
  }

  // The desktop switches tournaments before the phone reloads its rankings.
  for (const page of [desktop, phone]) {
    await page.reload()
    await page.getByText('Ewige Rangliste', { exact: true }).waitFor()
    await follow(page, 'Turniere', second.name)
    await follow(page, 'Turniere')
    await follow(page, third.name)
    await follow(page, 'Spieler')
    await follow(page, 'Turniere', third.name)
  }

  await follow(phone, 'Ranglisten')
  await phone.getByLabel('Turnier filtern', {exact:true}).selectOption(first.id)
  await phone.waitForURL('**/#ranglisten/'+first.id)
  await follow(phone, 'Turniere', third.name)

  const otherTab = await desktopSession.newPage()
  otherTab.setDefaultTimeout(10000)
  await otherTab.goto('/#spieler')
  await follow(otherTab, 'Turniere')
  await follow(otherTab, first.name)
  await follow(desktop, 'Spieler')
  await follow(desktop, 'Turniere', third.name)

  // Storage may be disabled in private browsing. In-tab navigation still works.
  await otherTab.addInitScript(() => Object.defineProperty(window, 'sessionStorage', {
    get() { throw new DOMException('Storage disabled', 'SecurityError') },
  }))
  await otherTab.reload()
  await heading(otherTab, first.name)
  await follow(otherTab, 'Spieler')
  await follow(otherTab, 'Turniere', first.name)
})
