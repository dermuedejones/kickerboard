// Run with `node test/roles.mjs`. Each device has its own cookies and local storage.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, label) => page.getByLabel(label, { exact: true })
const mobile = { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } }

async function checkWidth(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow <= 0, 'Horizontal overflow of ' + overflow + ' px')
}

async function submit(page, name) {
  const dialog = page.getByRole('dialog')
  await button(dialog, name).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function openProfile(page) {
  await page.locator('.profile-btn[data-enrolled="true"]').waitFor()
  await button(page, 'Spielermenü').tap()
  await button(page, 'Mein Profil').tap()
}

async function checkCamera(admin, viewer) {
  for (const device of [admin, viewer]) await button(device, 'Tischkamera').click()
  await viewer.getByText('Keine Liveübertragung').waitFor()
  assert.equal(await button(viewer, 'Kamera öffnen').count(), 0)
  await button(admin, 'Kamera öffnen').click()
  await admin.getByText('Vorschau', { exact: true }).waitFor()
  assert.equal(await viewer.locator('.camera-stage img').getAttribute('src'), null)
  await button(admin, 'Live übertragen').click()
  await viewer.locator('.camera-stage img').waitFor({state:'visible'})
  await viewer.waitForFunction(() => document.querySelector('.camera-stage img')?.naturalWidth > 0)
  assert.ok(await viewer.locator('.camera-stage img').isVisible())
  await checkWidth(viewer)
  // The spectator view uses the published feed without replacing the sender.
  await button(admin, 'Dashboard').click()
  await admin.locator('.tv-camera > img').waitFor()
  const firstFrame = await admin.locator('.tv-camera > img').getAttribute('src')
  await admin.waitForFunction(src => document.querySelector('.tv-camera > img')?.src !== src, firstFrame)
  await button(admin, 'Dashboard schließen').click()
  await button(admin, 'Übertragung beenden').waitFor()
  await button(admin, 'Spielplan').click()
  const frame = await viewer.locator('.camera-stage img').getAttribute('src')
  await viewer.waitForFunction(previous => {
    const img = document.querySelector('.camera-stage img')
    return img?.naturalWidth && img.src !== previous
  }, frame)
  await button(admin, 'Tischkamera').click()
  await button(admin, 'Übertragung beenden').click()
  await viewer.getByText('Keine Liveübertragung').waitFor()
  assert.equal(await viewer.locator('.camera-stage img').getAttribute('src'), null)
}

test('Mobile registration, profile approval, transfer to a new device and live camera', async t => {
  const root = 'scratch/roles-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  t.after(() => browser.close())
  const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const phone = await browser.newPage(mobile)
  const replacement = await browser.newPage(mobile)
  const errors = []
  for (const page of [admin, phone, replacement]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  }
  await admin.goto(url + '/#admin/' + adminKey)
  await button(admin, 'Einstellungen').waitFor()
  assert.equal(new URL(admin.url()).hash, '')
  await phone.goto(url)
  await button(phone, 'Mitspielen').waitFor()
  await checkWidth(phone)
  assert.equal(await button(phone, 'Einstellungen').count(), 0)
  assert.equal(await button(phone, 'Spieler hinzufügen').count(), 0)
  const options = button(phone, 'Weitere Optionen')
  assert.ok(await button(phone, 'Dunkelmodus').isHidden())
  await options.tap()
  await button(phone, 'Dunkelmodus').waitFor()
  assert.ok(await button(phone, 'Benachrichtigungen').isHidden())
  await button(phone, 'Dunkelmodus').tap()
  await phone.locator('html[data-theme=dark]').waitFor()
  await phone.reload()
  await options.tap()
  await button(phone, 'Hellmodus').waitFor()
  await options.tap()
  assert.equal(await admin.locator('html').getAttribute('data-theme'), 'light')

  await button(phone, 'Mitspielen').tap()
  await button(phone, 'Registrieren').tap()
  await field(phone, 'Benutzername').fill('Nele Wolf')
  await field(phone, 'Spitzname (optional)').fill('jonas weber')
  assert.ok(await button(phone, 'Registrieren').isDisabled())
  await field(phone, 'Spitzname (optional)').fill('Neon')
  await submit(phone, 'Registrieren')
  await admin.locator('tbody').getByText('Neon', { exact: true }).waitFor()
  assert.equal(await admin.locator('tbody tr').count(), 10)
  await openProfile(phone)
  assert.ok(await field(phone, 'Benutzername').evaluate(el => el.readOnly))
  await field(phone, 'Spitzname (optional)').fill('Feldhase')
  await field(phone, 'Spielerfoto').setInputFiles('public/images/anna.jpg')
  await button(phone, 'Foto ändern').waitFor()
  await submit(phone, 'Speichern')
  await admin.locator('tbody tr').filter({ hasText: 'Feldhase' }).locator('img').waitFor()
  await checkWidth(phone)
  const menu = button(phone, 'Spielermenü')
  assert.equal(await menu.getAttribute('aria-expanded'), 'false')
  await menu.tap()
  await button(phone, 'Pause starten').tap()
  await phone.locator('.profile-btn[data-paused="true"]').waitFor()
  await menu.tap()
  await button(phone, 'Wieder mitspielen').tap()
  await phone.locator('.profile-btn[data-paused="true"]').waitFor({ state: 'hidden' })

  // The account remains after logout. A pending request alone cannot use it.
  await openProfile(phone)
  await button(phone, 'Abmelden').tap()
  await submit(phone, 'Abmelden')
  await button(phone, 'Mitspielen').tap()
  await field(phone, 'Benutzername').selectOption({ label: 'Nele Wolf (Feldhase)' })
  await phone.getByLabel(/Hinweis an die Turnierleitung/).fill('Nele am grünen Tisch')
  await submit(phone, 'Profil beanspruchen')
  await button(phone, 'Anfrage prüfen').waitFor()
  assert.ok(await menu.isHidden())
  await button(admin, 'Einstellungen').getByText('1', { exact: true }).waitFor()
  await button(admin, 'Einstellungen').click()
  await admin.getByText(/Nele am grünen Tisch/).waitFor()
  await submit(admin, 'Freigeben')
  await openProfile(phone)
  assert.equal(await field(phone, 'Spitzname (optional)').inputValue(), 'Feldhase')
  await submit(phone, 'Abbrechen')

  await admin.getByRole('link', { name: 'Spieler', exact: true }).click()
  await admin.getByRole('button', { name: /^Feldhase Nele Wolf/ }).click()
  await button(admin, 'Zugangslink erstellen').click()
  const link = await field(admin, 'Zugangslink').inputValue()
  assert.ok(URL.canParse(link), 'Expected a player access URL')
  const recovery = new URL(link)
  assert.ok(/^#zugang\/[A-Za-z0-9_-]+$/.test(recovery.hash), 'Expected a personal access link')
  // The isolated test server listens on loopback only, even when the app advertises a LAN address.
  recovery.hostname = '127.0.0.1'
  await replacement.goto(recovery.href).catch(() => { throw new Error('Could not open the personal access link') })
  const welcome = replacement.getByRole('dialog', { name: 'Willkommen bei Kickerboard!', exact: true })
  await welcome.getByText('Hallo, Feldhase!', { exact: true }).waitFor()
  assert.ok(!new URL(replacement.url()).hash, 'The personal link must be removed from the address bar')
  await welcome.getByRole('link', { name: 'Zum Turnier' }).tap()
  await openProfile(replacement)
  assert.equal(await field(replacement, 'Benutzername').inputValue(), 'Nele Wolf')
  assert.equal(await field(replacement, 'Spitzname (optional)').inputValue(), 'Feldhase')
  await button(replacement, 'Foto ändern').waitFor()
  await submit(replacement, 'Abbrechen')
  await button(phone, 'Mitspielen').waitFor()
  assert.ok(await menu.isHidden())
  assert.equal(await replacement.locator('tbody tr').count(), 10)
  await checkWidth(replacement)

  await submit(admin, 'Fertig')
  await admin.getByRole('link', { name: 'Kickerboard' }).click()
  await checkCamera(admin, phone)
  assert.deepEqual(errors, [])
})
