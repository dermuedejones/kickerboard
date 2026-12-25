// Run with node test/qrWelcome.mjs. Each phone has an independent cookie jar.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const site = 'Kickerfreunde am See'
const greeting = page => page.getByRole('dialog', { name: 'Willkommen bei ' + site + '!', exact: true })
const openIds = dialog => dialog.locator('.welcome-open .welcome-join').evaluateAll(nodes => nodes.map(n => n.dataset.id).sort())

async function scan(page, url, status = 200) {
  const pending = page.waitForResponse(r => r.url().endsWith('/api/auth/redeem'))
  await page.goto(url).catch(() => { throw new Error('Could not open the personal access link') })
  const response = await pending
  assert.equal(response.status(), status)
  assert.equal(response.request().postDataJSON().welcome, true)
  assert.ok(!new URL(page.url()).hash, 'The personal link must be removed from the address bar')
  return response.json()
}

async function checkFit(dialog) {
  await dialog.evaluate(() => document.fonts.ready)
  const link = dialog.getByRole('link', { name: /^(Zum Turnier|Alle Turniere)$/ }).first()
  await link.scrollIntoViewIfNeeded()
  assert.ok(await link.evaluate(a => {
    const el = a.closest('dialog')
    const box = el.getBoundingClientRect()
    const action = a.getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
      action.top >= box.top && action.bottom <= box.bottom && el.scrollWidth <= el.clientWidth &&
      document.documentElement.scrollWidth <= innerWidth
  }), 'The welcome and its action must fit the phone screen')
}

test('Personal QR welcome appears once per profile, stays accessible and joins only on request', async t => {
  const root = 'scratch/qr-welcome-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const phone = (width, height) => browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width, height } })
  const first = await phone(390, 844)
  const second = await phone(320, 568)
  const owner = await phone(390, 844)
  const errors = []
  for (const page of [first, second, owner]) {
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
  }
  const api = owner.request
  assert.ok((await api.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  assert.ok((await api.post('/api/branding', { data: { title: site, revision: 0 } })).ok())
  const read = async () => (await api.get('/api/state')).json()
  const state = await read()
  const player = state.players[0]
  player.nickname = 'Feldhase'
  const outsider = { id: 'guest-player', name: 'Kim Wolf', image: '' }
  state.players.push(outsider)
  const [demo] = state.tournaments
  demo.registration = false
  const players = demo.players.slice(0, 4)
  const game = { id: 'next', a: players.slice(0, 2), b: players.slice(2), score: null }
  const cup = { id: 'cup', name: 'Sommerpokal', kind: 'day', finished: false, date: demo.date, players,
    registration: true, rounds: [{ id: 'round', date: demo.date, matches: [game] }] }
  const extra = { ...cup, id: 'extra', name: 'Herbstliga', players: demo.players.slice(2, 4), rounds: [] }
  const winter = { ...extra, id: 'winter', name: 'Winterpokal', registration: false }
  const finished = { ...extra, id: 'past', name: 'Frühjahrscup', finished: true, rounds: [{
    id: 'past-round', date: demo.date, matches: [{ id: 'past-game', a: [extra.players[0]], b: [extra.players[1]], score: [5, 1] }],
  }] }
  state.tournaments.push(cup, extra, winter, finished)
  assert.ok((await api.put('/api/state', { data: state })).ok())
  async function issue(playerId, lifetime) {
    const now = Date.now()
    const { token, expiresAt } = await (await api.post('/api/auth/link', { data: { playerId, lifetime } })).json()
    assert.ok(token)
    if (lifetime === 'forever') assert.equal(expiresAt, null)
    else assert.ok(expiresAt >= now + 86400000 && expiresAt <= Date.now() + 86400000)
    return '/#zugang/' + token
  }
  const daily = await issue(player.id, '24h')
  const permanent = await issue(outsider.id, 'forever')
  const { welcome } = await scan(first, daily)
  assert.deepEqual(welcome, { playerId: player.id, tournamentId: cup.id })
  const dialog = greeting(first)
  await dialog.getByText('Hallo, Feldhase!', { exact: true }).waitFor()
  await dialog.locator('.welcome-guide').waitFor()
  const picker = dialog.getByRole('combobox', { name: 'Turnier auswählen' })
  assert.equal(await picker.inputValue(), cup.id)
  const gamePreview = dialog.locator('.welcome-game')
  await gamePreview.getByText('Du bist dran!', { exact: true }).waitFor()
  await gamePreview.getByText('Max', { exact: true }).waitFor()
  assert.deepEqual(await openIds(dialog), [extra.id])
  await checkFit(dialog)
  await first.setViewportSize({ width: 320, height: 568 })
  await checkFit(dialog)

  // The profile sheet can return to this welcome with or without saving.
  const profile = first.getByRole('dialog', { name: 'Mein Profil', exact: true })
  const nickname = profile.getByLabel('Spitzname (optional)', { exact: true })
  await button(dialog, 'Profil bearbeiten').tap()
  await nickname.fill('Entwurf')
  await button(profile, 'Zurück').tap()
  await dialog.getByText('Hallo, Feldhase!', { exact: true }).waitFor()
  await button(dialog, 'Profil bearbeiten').tap()
  assert.equal(await nickname.inputValue(), 'Feldhase')
  await nickname.fill('Torjäger')
  await button(profile, 'Speichern').tap()
  await dialog.getByText('Hallo, Torjäger!', { exact: true }).waitFor()

  // Registration availability can change while the welcome is still open.
  const edited = await read()
  assert.equal(edited.players.find(p => p.id === player.id).nickname, 'Torjäger')
  edited.tournaments.find(t => t.id === extra.id).registration = false
  edited.tournaments.find(t => t.id === winter.id).registration = true
  assert.ok((await api.put('/api/state', { data: edited })).ok())
  await button(dialog.locator('.welcome-open'), 'Bei Winterpokal mitspielen').waitFor()
  assert.deepEqual(await openIds(dialog), [winter.id])
  await picker.selectOption(demo.id)
  await dialog.getByRole('heading', { name: demo.name }).waitFor()
  await dialog.getByRole('link', { name: 'Zum Turnier' }).tap()
  await first.waitForURL('**/#turnier/' + demo.id)
  await first.reload()
  await button(first, 'Spielermenü').waitFor()
  assert.equal(await dialog.count(), 0)
  for (const device of [first, second]) {
    assert.deepEqual(await scan(device, daily), { ok: true })
    await device.getByText('Spielerprofil verbunden', { exact: true }).waitFor()
    assert.equal(await device.getByRole('dialog').count(), 0)
  }
  await button(first, 'Mitspielen').waitFor()

  // Cancelling the role change must leave both the admin session and the welcome intact.
  await scan(owner, permanent, 409)
  await button(owner, 'Abbrechen').tap()
  await button(owner, 'Einstellungen').waitFor()
  assert.equal((await (await api.get('/api/session')).json()).session.admin, true)
  await scan(owner, permanent, 409)
  await button(owner, 'Zugang wechseln').tap()
  const general = greeting(owner)
  await general.getByText('Hallo, Kim Wolf!', { exact: true }).waitFor()
  assert.deepEqual(await openIds(general), [cup.id, winter.id])
  await checkFit(general)
  await general.getByRole('link', { name: 'Alle Turniere' }).tap()
  await owner.waitForURL('**/#turniere')
  const roster = state.tournaments.map(t => t.players)
  assert.deepEqual((await read()).tournaments.map(t => t.players), roster)

  async function reopen() {
    await button(owner, 'Mein Profil').tap()
    await button(owner.getByRole('dialog'), 'Willkommensseite').tap()
    await general.getByText('Hallo, Kim Wolf!', { exact: true }).waitFor()
  }
  await reopen()
  const join = button(general.locator('.welcome-open .welcome-join[data-id="cup"]'), 'Bei Sommerpokal mitspielen')
  const joining = owner.waitForResponse(r => r.url().endsWith('/api/player/join'))
  await join.tap()
  const response = await joining
  assert.equal(response.status(), 200)
  assert.equal(response.request().postDataJSON().tournamentId, cup.id)
  await owner.waitForURL('**/#turnier/' + cup.id)
  await owner.getByText('Du nimmst jetzt teil', { exact: true }).waitFor()
  await owner.locator('.profile-btn[data-enrolled="true"]').waitFor()
  const joined = state.tournaments.map(t => t.id === cup.id ? [...t.players, outsider.id] : t.players)
  assert.deepEqual((await read()).tournaments.map(t => t.players), joined)
  await button(owner, 'Spielermenü').tap()
  await reopen()
  assert.deepEqual(await openIds(general), [winter.id])
  await button(general, 'Schließen').tap()

  // Joining a tournament must not rearm the automatic welcome for this profile.
  assert.deepEqual(await scan(owner, permanent), { ok: true })
  await owner.getByText('Spielerprofil verbunden', { exact: true }).waitFor()
  assert.equal(await owner.getByRole('dialog').count(), 0)
  assert.deepEqual((await read()).tournaments.map(t => t.players), joined)

  // A signed-in visitor can edit their profile before joining another tournament.
  await owner.goto('/#turnier/' + winter.id)
  await button(owner, 'Mitspielen').waitFor()
  await button(owner, 'Spielermenü').tap()
  await button(owner, 'Mein Profil').waitFor()
  assert.ok(await button(owner, 'Pause starten').isHidden())
  assert.ok(await button(owner, 'Wieder mitspielen').isHidden())
  assert.deepEqual(errors, [])
})
