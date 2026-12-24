// Run with `node test/delegation.mjs`. The two devices share only a temporary server.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByLabel(name, { exact: true })
const adminActions = ['Einstellungen', 'Neues Turnier', 'Turnieroptionen']
const playerActions = ['Mein Profil', 'Pause starten', 'Weitere Optionen']
const enable = 'Admin-Modus einschalten'
const disable = 'Admin-Modus ausschalten'

async function submit(page, name) {
  const dialog = page.getByRole('dialog')
  await button(dialog, name).click()
  await dialog.waitFor({ state: 'hidden' })
}

async function checkWidth(page) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    return document.documentElement.scrollWidth - document.documentElement.clientWidth
  })
  assert.ok(overflow <= 0, 'Horizontal overflow of ' + overflow + ' px at ' + page.viewportSize().width + ' px')
}

async function checkPlayer(page, mode) {
  const active = mode === 'enabled'
  const visible = [...playerActions, ...(active ? [...adminActions, disable] : mode === 'disabled' ? [enable] : [])]
  for (const name of visible) await button(page, name).waitFor()
  for (const name of [...adminActions, enable, disable]) {
    if (!visible.includes(name)) await button(page, name).waitFor({ state: 'hidden' })
  }
  await checkWidth(page)
  const notifications = button(page, 'Benachrichtigungen')
  assert.ok(await notifications.isHidden())
  await button(page, 'Weitere Optionen').tap()
  await notifications.waitFor()
  await checkWidth(page)
  await button(page, 'Weitere Optionen').tap()
  await notifications.waitFor({ state: 'hidden' })
}

test('A player can switch delegated admin mode and keeps the same profile when access is revoked', async t => {
  const root = 'scratch/delegation-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const owner = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const phone = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  const errors = []
  for (const page of [phone, owner]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  }
  const session = async () => (await (await phone.request.get(url + '/api/session')).json()).session
  await owner.goto(url + '/#admin/' + adminKey)
  await button(owner, 'Einstellungen').waitFor()
  await checkWidth(owner)
  await phone.goto(url)
  await button(phone, 'Mitspielen').tap()
  await button(phone, 'Registrieren').tap()
  await field(phone, 'Benutzername').fill('Nele Wolf')
  await submit(phone, 'Registrieren')
  await checkPlayer(phone, 'player')
  const { playerId } = await session()
  assert.ok(playerId)

  await owner.getByRole('link', { name: 'Spieler', exact: true }).click()
  const tile = owner.locator('.player-tile').filter({ hasText: 'Nele Wolf' })
  await tile.click()
  const networks = ['192.168.1.23','10.1.2.34'].map(ip => url.replace('127.0.0.1', ip))
  await owner.route('**/api/network', route => route.fulfill({ json:{ origins:networks } }))
  await button(owner, 'Admin-Link erstellen').click()
  const original = new URL(await field(owner, 'Admin-Link').inputValue())
  assert.equal(original.origin, networks[0])
  await field(owner, 'Netzwerkadresse für Admin-Link').selectOption(networks[1])
  const link = new URL(await field(owner, 'Admin-Link').inputValue())
  assert.equal(link.origin, networks[1])
  assert.equal(link.hash, original.hash)
  assert.match(link.hash, /^#mitadmin\/[A-Za-z0-9_-]+$/)
  await checkWidth(owner)
  await submit(owner, 'Schließen')

  // Keep the registered player's existing browser cookies. Our server listens only on loopback.
  link.hostname = '127.0.0.1'
  await phone.goto(link.href)
  await checkPlayer(phone, 'enabled')
  assert.equal(new URL(phone.url()).hash, '')
  assert.equal((await session()).playerId, playerId)
  for (const width of [320, 360, 430, 390]) {
    await phone.setViewportSize({ width, height: 844 })
    await checkPlayer(phone, 'enabled')
  }

  await button(phone, 'Pause starten').tap()
  await button(phone, 'Wieder mitspielen').tap()
  await button(phone, 'Pause starten').waitFor()
  await button(phone, 'Mein Profil').tap()
  const profile = phone.getByRole('dialog')
  assert.equal(await field(profile, 'Benutzername').inputValue(), 'Nele Wolf')
  assert.ok(await field(profile, 'Benutzername').evaluate(input => input.readOnly))
  for (const name of ['Admin-Link erstellen', 'Zugangslink erstellen', 'Spieler löschen']) {
    assert.equal(await button(profile, name).count(), 0)
  }
  await field(profile, 'Spitzname (optional)').fill('Feldhase')
  await submit(phone, 'Speichern')
  await tile.getByText('Feldhase', { exact: true }).waitFor()

  await button(phone, disable).tap()
  await checkPlayer(phone, 'disabled')
  await phone.reload()
  await checkPlayer(phone, 'disabled')
  await button(phone, enable).tap()
  await checkPlayer(phone, 'enabled')

  await tile.click()
  await button(owner, 'Admin-Zugriff entziehen').click()
  await submit(owner, 'Zugriff entziehen')
  await checkPlayer(phone, 'player')
  const revoked = await session()
  assert.equal(revoked.admin, false)
  assert.equal(revoked.playerId, playerId)
  await button(phone, 'Mein Profil').tap()
  assert.equal(await field(profile, 'Spitzname (optional)').inputValue(), 'Feldhase')
  await submit(phone, 'Abbrechen')
  await button(owner, 'Einstellungen').waitFor()
  await checkWidth(owner)
  assert.deepEqual(errors, [])
})
