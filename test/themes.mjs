// Run with `node test/themes.mjs`. All preferences belong to an isolated browser.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const modes = { light: 'Hell', dark: 'Dunkel' }
const palettes = { classic: 'Klassisch', christmas: 'Weihnachten', birthday: 'Geburtstag', party: 'Party' }

async function checkSelection(page, mode, palette) {
  await page.locator('html[data-theme="' + mode + '"][data-palette="' + palette + '"]').waitFor()
  const dialog = page.getByRole('dialog')
  for (const [value, label] of Object.entries({ ...modes, ...palettes })) {
    assert.equal(await button(dialog, label).getAttribute('aria-pressed'), String(value === mode || value === palette), label)
  }
  assert.ok(await dialog.evaluate(async el => {
    await document.fonts.ready
    const box = el.getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
      document.documentElement.scrollWidth <= document.documentElement.clientWidth
  }), 'Appearance dialog must fit a small phone')
}

// Sample rendered surfaces and accents, independently of the theme switch and its swatches.
async function colors(page, selectors) {
  return page.evaluate(async selectors => {
    const nodes = selectors.map(selector => document.querySelector(selector))
    const transitions = nodes.flatMap(node => node.getAnimations()).filter(a => a instanceof CSSTransition)
    await Promise.allSettled(transitions.map(a => a.finished))
    return JSON.stringify(nodes.map(node => {
      const style = getComputedStyle(node)
      return [style.backgroundColor, style.backgroundImage, style.color]
    }))
  }, selectors)
}

test('Appearance honors a legacy dark preference and applies saved palettes to the app and dashboard', async t => {
  const root = 'scratch/themes-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const server = createServer({ database: ':memory:', demo: true, root })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const context = await browser.newContext({
    isMobile: true, hasTouch: true, viewport: { width: 320, height: 640 }, colorScheme: 'light', reducedMotion: 'reduce',
  })
  const phone = await context.newPage()
  phone.setDefaultTimeout(10000)
  const dialog = phone.getByRole('dialog')
  const options = button(phone.locator('header'), 'Weitere Optionen')
  const open = async () => {
    await options.waitFor()
    assert.ok(await button(phone, 'Darstellung').isHidden())
    await options.tap()
    await button(phone, 'Darstellung').tap()
  }
  const finish = async () => {
    await button(dialog, 'Fertig').tap()
    await dialog.waitFor({ state: 'hidden' })
  }
  const saved = () => phone.evaluate(() => [localStorage.getItem('kicker-theme'), localStorage.getItem('kicker-palette')])
  await phone.goto(url)
  await open()
  await checkSelection(phone, 'light', 'classic')
  await dialog.locator('.palette-card img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())))
  assert.equal(await dialog.locator('.palette-card img').count(), 4)
  await finish()

  await phone.evaluate(() => {
    localStorage.setItem('kicker-theme', 'dark')
    localStorage.removeItem('kicker-palette')
  })
  await phone.reload()
  await open()
  await checkSelection(phone, 'dark', 'classic')
  const mainColors = new Set()
  const boardColors = new Set()
  for (const [value, label] of Object.entries(palettes)) {
    if (value !== 'classic') {
      await open()
      await button(dialog, label).tap()
    }
    await checkSelection(phone, 'dark', value)
    mainColors.add(await colors(phone, ['html', '.cup-head', '.cup-state', 'nav a[aria-current]']))
    await finish()
    assert.deepEqual(await saved(), ['dark', value])
    await button(phone, 'Dashboard').tap()
    await phone.locator('.tv-board').waitFor()
    boardColors.add(await colors(phone, ['.tv-board', '.tv-standings', '.tv-section-head h2 svg', '.tv-rank']))
    await button(phone, 'Dashboard schließen').tap()
    await phone.locator('.tv-board').waitFor({ state: 'hidden' })
  }
  assert.equal(mainColors.size, 4, 'Each palette should change the tournament view')
  assert.equal(boardColors.size, 4, 'Each palette should change the dashboard')

  await phone.reload()
  await open()
  await checkSelection(phone, 'dark', 'party')
  await button(dialog, 'Hell').tap()
  await checkSelection(phone, 'light', 'party')
  await button(dialog, 'Klassisch').tap()
  await checkSelection(phone, 'light', 'classic')
  await button(dialog, 'Dunkel').tap()
  await checkSelection(phone, 'dark', 'classic')
  await finish()
  assert.deepEqual(await saved(), ['dark', 'classic'])

  // The spectator tab uses the same browser preferences without leaving the display.
  const tv = await context.newPage()
  tv.setDefaultTimeout(10000)
  await tv.goto(url + '/#dashboard/demo-cup')
  await tv.locator('.tv-board').waitFor()
  await open()
  await button(dialog, 'Weihnachten').tap()
  await finish()
  await tv.locator('html[data-palette=christmas]').waitFor()
  await button(tv, 'Darstellung').tap()
  await button(tv.getByRole('dialog'), 'Geburtstag').tap()
  await tv.keyboard.press('Escape')
  await tv.getByRole('dialog').waitFor({ state:'hidden' })
  assert.equal(new URL(tv.url()).hash, '#dashboard/demo-cup')
  await phone.locator('html[data-palette=birthday]').waitFor()
  await options.tap()
  await button(phone, 'Hellmodus').tap()
  await tv.locator('html[data-palette=birthday][data-theme=light]').waitFor()
  assert.ok(await button(phone, 'Dunkelmodus').isHidden())
})
