// Run with `node test/bar.mjs`. The demo and the long-name fixture stay in memory.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('The compact tournament bar keeps switching and details accessible for guests and admins', async t => {
  const root = 'scratch/bar-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const details = 'button[aria-label="Turnierdetails"]'
  const setup = await browser.newPage()
  await setup.goto(url + '/#admin/' + adminKey)
  await setup.locator(details).waitFor() // Also available without a description.
  const state = await (await setup.request.get(url + '/api/state')).json()
  const name = 'Vereinsmeisterschaft'.repeat(6).slice(0, 120)
  const description = 'Treffpunkt im Vereinsheim am großen Kickertisch. '.repeat(15).slice(0, 600).trim()
  Object.assign(state.tournaments[0], { name, description })
  assert.equal((await setup.request.put(url + '/api/state', { data: state })).status(), 200)
  await setup.close()

  for (const width of [390, 320, 820, 821, 1440]) for (const admin of [false, true]) {
    const label = (admin ? 'Admin' : 'Guest') + ' at ' + width + 'px'
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width < 500, hasTouch: width < 500 })
    page.setDefaultTimeout(7500)
    await page.goto(url + (admin ? '/#admin/' + adminKey : '/'))
    const bar = page.locator('.cup-head')
    await bar.waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.getByRole('button', { name: 'Turnieroptionen' }).count(), Number(admin), label)
    const height = (await bar.boundingBox()).height
    assert.ok(height > 0 && height <= 56, label + ' has height ' + height)
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth &&
      document.documentElement.scrollWidth <= document.documentElement.clientWidth), label + ' overflows')
    assert.equal(await bar.evaluate(el => !!el.closest('header')),width <= 820,label)
    if (width <= 820) {
      assert.equal(await page.locator('main>.cup-head').count(),0)
      assert.ok((await page.locator('header').boundingBox()).height <= 105,label)
      assert.equal(await page.locator('[data-react="tournament"]').count(),0)
      assert.ok(await bar.locator(details).isVisible())
      assert.deepEqual(await page.getByRole('navigation').getByRole('link').allInnerTexts(),['Turniere','Spieler','Ranglisten'])
      assert.equal((await page.locator('.board-tools').boundingBox()).height,0)
    }
    const camera = page.getByRole('button', { name: 'Tischkamera' })
    assert.ok(await camera.locator('svg').isVisible() || await camera.getByText('Tischkamera').isVisible(),
      label + ' camera tab has no visible icon or label')
    await bar.locator('h1').getByRole('button').press('Enter')
    if (width <= 820) {
      const info = page.getByRole('dialog',{ name, exact:true })
      await info.locator('[data-react="tournament"]').waitFor()
      assert.ok(await info.getByRole('button',{name:'Dashboard'}).isVisible())
      await info.getByRole('button',{name:'Turnier wechseln'}).click()
    }
    const picker = page.getByRole('dialog', { name: 'Turnier wechseln' })
    await picker.waitFor()
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    await page.locator(details).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(description, { exact: true }).waitFor()
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), label + ' details overflow')
    await page.close()
  }
})
