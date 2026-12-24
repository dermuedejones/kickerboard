import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('Header options fit small screens and support touch, keyboard and focus return', async t => {
  const root = 'scratch/header-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const server = createServer({ database: ':memory:', demo: true, root })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({ baseURL, hasTouch: true, reducedMotion: 'reduce' })
  page.setDefaultTimeout(9000)
  const button = name => page.getByRole('button', { name, exact: true })
  const trigger = button('Weitere Optionen')
  const options = page.getByRole('group', {name:'Weitere Optionen'})
  const focused = locator => locator.evaluate(el => document.activeElement === el)
  const closed = async () => {
    await options.waitFor({state:'hidden'})
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    for (const name of ['Darstellung','Dunkelmodus','Hellmodus','Benachrichtigungen','Über Kickerboard']) {
      assert.ok(await button(name).isHidden())
    }
  }
  await page.goto('/')
  await page.setViewportSize({width:320, height:568})
  await trigger.tap()
  assert.equal(await options.getByRole('button').last().textContent(), 'Über Kickerboard')
  await button('Über Kickerboard').tap()
  const about = page.getByRole('dialog', { name:'Über Kickerboard' })
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  await about.getByText('Version ' + version, { exact:true }).waitFor()
  await about.getByRole('heading', { name:'Kickerboard Community Licence 1.0' }).waitFor()
  const repo = 'https://github.com/dermuedejones/kickerboard'
  assert.deepEqual(await about.getByRole('link').evaluateAll(links => links.map(a => a.getAttribute('href'))),
    [repo, repo + '/releases', repo + '/issues', repo + '/blob/main/LICENSE', '/THIRD_PARTY_LICENSES.txt'])
  const notices = await page.request.get('/THIRD_PARTY_LICENSES.txt')
  assert.ok(notices.ok())
  assert.match(notices.headers()['content-type'], /^text\/plain/)
  assert.equal(await notices.text(), readFileSync('public/THIRD_PARTY_LICENSES.txt', 'utf8'))
  await page.context().setOffline(true)
  await about.locator('summary').tap()
  const normalize = text => text.trim().replace(/\s+/g, ' ')
  assert.equal(normalize(await about.locator('details [lang=en]').innerText()), normalize(readFileSync('LICENSE', 'utf8')))
  assert.ok(await about.evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.context().setOffline(false)
  await button('Schließen').tap()
  await closed()
  assert.ok(await focused(trigger))
  await page.setViewportSize({width:1280, height:720})
  await button('Mitspielen').click()
  await button('Registrieren').click()
  await page.getByLabel('Benutzername', { exact:true }).fill('Anna Sommerfeld')
  await button('Registrieren').click()
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await page.evaluate(() => document.fonts.ready)
  await closed()
  for (const width of [320, 360, 390, 590, 768, 821, 1024, 1440]) {
    await page.setViewportSize({width, height:800})
    const height = (await page.locator('header').boundingBox()).height
    await trigger.tap()
    await options.waitFor()
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
    assert.equal((await page.locator('header').boundingBox()).height, height)
    assert.ok(height <= 116, 'Header wrapped at ' + width)
    assert.ok(await options.evaluate(group => {
      const box = group.getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && group.scrollWidth <= group.clientWidth &&
        document.documentElement.scrollWidth <= innerWidth && [...group.querySelectorAll('button')].every(b => b.clientHeight >= 44)
    }), 'Menu must fit at ' + width)
    await page.touchscreen.tap(6, 8)
    await closed()
  }
  await trigger.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  assert.ok(await focused(button('Darstellung')))
  await page.keyboard.press('Escape')
  await closed()
  assert.ok(await focused(trigger))
  await page.keyboard.press('Space')
  await page.keyboard.press('Shift+Tab')
  await closed()
  assert.ok(await focused(button('Mein Profil')))
  for (const name of ['Darstellung','Benachrichtigungen','Über Kickerboard']) {
    await trigger.click()
    await button(name).click()
    await page.getByRole('dialog', { name, exact:true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state:'hidden'})
    await closed()
    assert.ok(await focused(trigger))
  }
})
