// Run with `node test/themes.mjs`. All preferences belong to an isolated browser.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const modes = { light: 'Hell', dark: 'Dunkel' }
const added = { arcade: 'Neon Arcade', stadium: 'Flutlicht', retro: 'Retro', oktoberfest: 'Oktoberfest' }
const palettes = { classic: 'Klassisch', christmas: 'Weihnachten', birthday: 'Geburtstag', party: 'Party', ...added }

async function checkSelection(page, mode, palette) {
  await page.locator('html[data-theme="' + mode + '"][data-palette="' + palette + '"]').waitFor()
  const dialog = page.getByRole('dialog')
  const states = await dialog.locator('button[aria-pressed]').evaluateAll(buttons =>
    Object.fromEntries(buttons.map(b => [b.textContent.trim(), b.getAttribute('aria-pressed')])))
  for (const [value, label] of Object.entries({ ...modes, ...palettes })) {
    assert.equal(states[label], String(value === mode || value === palette), label)
  }
  assert.ok(await dialog.evaluate(async el => {
    await document.fonts.ready
    const box = el.getBoundingClientRect()
    const labelsFit = [...el.querySelectorAll('.palette-card span')].every(label => {
      const card = label.closest('button').getBoundingClientRect()
      const rect = label.getBoundingClientRect()
      return rect.width > 0 && label.scrollWidth <= label.clientWidth && rect.bottom <= card.bottom
    })
    return labelsFit && box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
      document.documentElement.scrollWidth <= document.documentElement.clientWidth
  }), 'Appearance dialog must fit a small phone')
}

// Measure actual foreground/background pairs after button transitions have settled.
async function checkContrast(page, pairs, theme) {
  const ratios = await page.evaluate(async pairs => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    function paint(color) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    function luminance() {
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, n => n / 255)
        .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    return Promise.all(pairs.map(async ([text, panel = text]) => {
      const el = document.querySelector(text)
      await Promise.allSettled(el.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished))
      // Silver and bronze rank badges use translucent fills over the panel.
      const layers = []
      for (let node=document.querySelector(panel);node;node=node.parentElement) {
        layers.push(getComputedStyle(node).backgroundColor)
      }
      paint('white')
      layers.reverse().forEach(paint)
      const b = luminance()
      paint(getComputedStyle(el).color)
      const a = luminance()
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }))
  }, pairs)
  ratios.forEach((ratio, i) => assert.ok(ratio >= 4.5, theme + ' ' + pairs[i][0] + ' contrast ' + ratio.toFixed(2)))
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
  const root = 'scratch/dashboard-light/dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const api = (await browser.newContext({ baseURL: url })).request
  assert.ok((await api.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const data = await (await api.get('/api/state')).json()
  const [cup] = data.tournaments
  cup.rounds.push({ id: 'later', date: cup.date, matches: [
    { id: 'second', a: ['demo-jonas','demo-lena'], b: ['demo-felix','demo-anna'], score: null },
    { id: 'third', a: ['demo-max'], b: ['demo-david'], score: null },
    { id: 'fourth', a: ['demo-mia'], b: ['demo-tim'], score: null },
  ] })
  assert.ok((await api.put('/api/state', { data })).ok())
  const context = await browser.newContext({
    isMobile: true, hasTouch: true, viewport: { width: 320, height: 568 }, colorScheme: 'light', reducedMotion: 'reduce',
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
  const openDashboard = async () => {
    assert.ok(await button(phone, 'Dashboard').isHidden())
    await button(phone, 'Turnierdetails').tap()
    await button(dialog, 'Dashboard').tap()
    await dialog.waitFor({ state: 'hidden' })
    await phone.locator('.tv-board').waitFor()
  }
  const saved = () => phone.evaluate(() => [localStorage.getItem('kicker-theme'), localStorage.getItem('kicker-palette')])
  await phone.goto(url)
  await open()
  await checkSelection(phone, 'light', 'classic')
  assert.deepEqual(await dialog.locator('.palette-card span').allTextContents(), Object.values(palettes))
  const previews = await dialog.locator('.palette-card img').evaluateAll(imgs => Promise.all(imgs.map(async img => {
    await img.decode()
    return img.naturalWidth && new URL(img.currentSrc).pathname
  })))
  assert.deepEqual(previews, Object.keys(palettes).map(id => '/themes/' + id + '.svg'))
  await finish()
  await openDashboard()
  await phone.locator('html[data-theme=dark] .tv-board').waitFor()
  await button(phone, 'Dashboard schließen').tap()
  await phone.locator('html[data-theme=light] header').waitFor()

  await phone.evaluate(() => {
    localStorage.setItem('kicker-theme', 'dark')
    localStorage.removeItem('kicker-palette')
  })
  await phone.reload()
  await open()
  await checkSelection(phone, 'dark', 'classic')
  // Keep the spectator tab open as the phone switches modes and palettes.
  const tv = await context.newPage()
  tv.setDefaultTimeout(10000)
  await tv.goto(url + '/#dashboard/demo-cup')
  await tv.locator('.tv-board').waitFor()
  const panel = tv.getByRole('dialog')
  const screenshot = async name => {
    if (process.env.THEME_SHOTS) await tv.screenshot({path:'scratch/dashboard-light/'+name+'.png'})
  }
  await button(tv,'Seitenwechsel pausieren').tap()
  await button(tv, 'Darstellung').tap()
  await checkSelection(tv, 'dark', 'classic')
  await button(panel, 'Fertig').tap()
  for (const mode of ['light', 'dark']) {
    // Keep the site and dashboard in opposite modes, including across tabs.
    const boardMode = mode === 'dark' ? 'light' : 'dark'
    const mainColors = new Set()
    const boardColors = new Set()
    await button(dialog, modes[mode]).tap()
    await button(tv, 'Darstellung').tap()
    await button(panel, modes[boardMode]).tap()
    await checkSelection(tv, boardMode, mode==='light'?'classic':'oktoberfest')
    await screenshot('appearance-'+boardMode)
    await button(panel, 'Fertig').tap()
    assert.equal(await tv.evaluate(()=>localStorage.getItem('kicker-dashboard-theme')),boardMode)
    for (const [value, label] of Object.entries(palettes)) {
      await button(dialog, label).tap()
      await checkSelection(phone, mode, value)
      assert.deepEqual(await saved(), [mode, value])
      await tv.locator('html[data-theme="' + boardMode + '"][data-palette="' + value + '"]').waitFor()
      mainColors.add(await colors(phone, ['html', '.cup-head', '.cup-state', 'nav a[aria-current]']))
      boardColors.add(await colors(tv, ['.tv-board', '.tv-standings', '.tv-section-head h2 svg']))
      if (value in added) {
        await checkContrast(phone, [['dialog h2', 'dialog'], ['.appearance-actions small', 'dialog'],
          ['.appearance-actions button']], mode + ' ' + label)
      }
      await checkContrast(tv, [['.tv-queue h2', '.tv-queue'], ['.tv-standings h2', '.tv-standings'],
        ['.tv-standings small', '.tv-standings'], ['.tv-position','.tv-queue'], ['.tv-queue em','.tv-queue'],
        ['.tv-table th','.tv-table thead'],['.tv-player','.tv-standings'], ['.tv-rank.r1'], ['.tv-rank.r2'],
        ['.tv-standings td:last-child','.tv-standings']], boardMode + ' ' + label)
      assert.equal(await tv.locator('.tv-camera').evaluate(el=>getComputedStyle(el).colorScheme),'dark')
      assert.equal(await tv.locator('.tv-board').evaluate(el=>getComputedStyle(el).colorScheme), boardMode)
      await screenshot(value+'-'+boardMode)
    }
    assert.equal(mainColors.size, Object.keys(palettes).length, mode + ' tournament palettes')
    assert.equal(boardColors.size, Object.keys(palettes).length, boardMode + ' dashboard palettes')
  }
  await finish()
  await openDashboard()
  await phone.locator('html[data-theme=light]').waitFor()
  await button(phone, 'Dashboard schließen').tap()
  await phone.locator('.tv-board').waitFor({ state: 'hidden' })
  await phone.locator('html[data-theme=dark]').waitFor()

  await phone.reload()
  await open()
  await checkSelection(phone, 'dark', 'oktoberfest')
  await button(dialog, 'Hell').tap()
  await checkSelection(phone, 'light', 'oktoberfest')
  await button(dialog, 'Klassisch').tap()
  await checkSelection(phone, 'light', 'classic')
  await button(dialog, 'Dunkel').tap()
  await checkSelection(phone, 'dark', 'classic')
  await finish()
  assert.deepEqual(await saved(), ['dark', 'classic'])

  // The spectator tab uses the same browser preferences without leaving the display.
  await open()
  await button(dialog, 'Neon Arcade').tap()
  await finish()
  await tv.locator('html[data-palette=arcade]').waitFor()
  await tv.reload()
  await tv.locator('.tv-board').waitFor()
  await tv.locator('html[data-theme=light][data-palette=arcade]').waitFor()
  await button(tv, 'Darstellung').tap()
  await button(tv.getByRole('dialog'), 'Retro').tap()
  await tv.keyboard.press('Escape')
  await tv.getByRole('dialog').waitFor({ state:'hidden' })
  assert.equal(new URL(tv.url()).hash, '#dashboard/demo-cup')
  await phone.locator('html[data-palette=retro]').waitFor()
  await options.tap()
  await button(phone, 'Hellmodus').tap()
  await tv.locator('html[data-palette=retro][data-theme=light]').waitFor()
  assert.ok(await button(phone, 'Dunkelmodus').isHidden())
  for (const [width,height] of [[390,844],[740,390],[820,1180],[1366,768]]) {
    await tv.setViewportSize({width,height})
    await tv.locator('.tv-board').evaluate(async el=>{
      await document.fonts.ready
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      if (el.scrollWidth>el.clientWidth || el.scrollHeight>el.clientHeight+1) throw Error('Dashboard overflows '+innerWidth)
    })
    await screenshot('retro-'+width)
  }
  await button(tv,'Vollbild').tap()
  await tv.waitForFunction(()=>!!document.fullscreenElement)
  await button(tv,'Darstellung').tap()
  await button(panel,'Klassisch').tap()
  await button(panel,'Fertig').tap()
  await screenshot('fullscreen')
  const match=cup.rounds.at(-2).matches.at(-1)
  assert.ok((await api.patch('/api/score',{data:{tournamentId:cup.id,match,score:[5,2]}})).ok())
  await tv.locator('.tv-result').waitFor()
  await tv.locator('.tv-table .elo-shift').first().waitFor()
  await screenshot('result')
  assert.ok(await tv.evaluate(()=>!!document.fullscreenElement))
})
