// Run with `node test/tournamentStats.mjs`. Both sessions share only the in-memory demo.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const options = (page, name) => button(page, 'Turnieroptionen für ' + name)

async function checkStats(stats, expected) {
  for (const [key, count] of Object.entries(expected)) {
    await stats.locator('[data-stat="' + key + '"] dd').filter({ hasText: new RegExp('^' + count + '$') }).waitFor()
  }
  assert.ok(await stats.evaluate(el => [el, el.closest('dialog, .cup-list-row'), document.documentElement]
    .every(node => node.scrollWidth <= node.clientWidth)), 'Tournament statistics overflow')
}

test('Tournament details update live for guests and the list shows totals only to admins', async t => {
  const root = 'scratch/tournament-stats-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const viewport = { width: 320, height: 740 }
  const guest = await browser.newPage({ viewport, isMobile: true, hasTouch: true })
  const admin = await browser.newPage()
  for (const page of [guest, admin]) {
    page.setDefaultTimeout(10000)
    await page.goto(page === guest ? url : url + '/#admin/' + adminKey)
    await button(page,'Turnierdetails').waitFor()
  }
  await button(guest,'Turnierdetails').tap()
  const details = guest.locator('.cup-details .tournament-stats')
  // The twelfth demo game is open. Each scored game contributes its goals once, even in doubles.
  const expected = { participants: 9, games: 11, goals: 82, photos: 0, entries: 0, reactions: 0 }
  await checkStats(details, expected)

  await admin.getByRole('button', { name: 'Galerie' }).click()
  await admin.getByLabel('Fotos auswählen').setInputFiles(['public/images/anna.jpg', 'public/images/tim.jpg'])
  await admin.getByRole('button', { name: 'Hochladen' }).click()
  await admin.locator('.gallery-grid .photo-tile').nth(1).waitFor()
  await admin.getByLabel('Gästebucheintrag').fill('Schönes Turnier!')
  await admin.getByRole('button', { name: 'Eintrag senden' }).click()
  expected.photos = 2
  expected.entries = 1
  await checkStats(details, expected)

  const photo = await admin.locator('[data-react="photo"]').first().getAttribute('data-target')
  const entry = await admin.locator('[data-react="entry"]').first().getAttribute('data-target')
  for (const [kind, id] of [['tournament', 'demo-cup'], ['match', 'demo-game-1-0'], ['photo', photo], ['entry', entry]]) {
    assert.ok((await admin.request.post(url + '/api/reactions/demo-cup', { data: { kind, id, emoji: '🔥' } })).ok())
  }
  assert.ok((await guest.request.post(url + '/api/reactions/demo-cup', { data: { kind: 'photo', id: photo, emoji: '🔥' } })).ok())
  expected.reactions = 5
  await checkStats(details, expected)

  await guest.keyboard.press('Escape')
  for (const page of [guest, admin]) {
    await page.goto(url + '/#turniere')
    await page.locator('.cup-list-row').waitFor()
  }
  const list = '.cup-list-row .tournament-stats'
  assert.equal(await guest.locator(list).count(), 0)
  assert.equal(await guest.getByRole('button', { name: /^Turnieroptionen/ }).count(), 0)
  await checkStats(admin.locator(list), expected)

  // The keyboard action is separate from the link into the tournament.
  const active = options(admin, 'Feierabend-Cup')
  assert.equal(await active.getAttribute('aria-haspopup'), 'dialog')
  await active.focus()
  await admin.keyboard.press('Enter')
  const dialog = admin.getByRole('dialog', { name: 'Turnieroptionen' })
  await dialog.getByText('Feierabend-Cup', { exact: true }).waitFor()
  await button(dialog, 'Turnier beenden').waitFor()
  await admin.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(new URL(admin.url()).hash, '#turniere')
  await admin.setViewportSize(viewport)
  await checkStats(admin.locator(list), expected)

  const read = async () => (await admin.request.get(url + '/api/state')).json()
  const state = await read()
  const { date, rounds } = state.tournaments[0]
  const game = rounds[0].matches[0]
  const name = 'Abendrunde der Tischkickermannschaften'
  state.tournaments.push({
    id: 'archive', date, name, kind: 'day', finished: true, players: [...game.a, ...game.b],
    rounds: [{ id: 'archive-round', date, matches: [{ ...game, id: 'archive-game' }] }],
  })
  assert.ok((await admin.request.put(url + '/api/state', { data: state })).ok())

  // Switch the phone to a delegated admin and reopen only the selected row.
  const react = emoji => guest.request.post(url + '/api/reactions/demo-cup', {
    data: { kind: 'tournament', id: 'demo-cup', emoji },
  })
  assert.ok((await react('👍')).ok())
  for (const [grant, redeem] of [['link','redeem'], ['admin-link','redeem-admin']]) {
    const invite = await admin.request.post(url + '/api/auth/' + grant, { data: { playerId: game.a[0] } })
    assert.ok(invite.ok())
    assert.ok((await guest.request.post(url + '/api/auth/' + redeem, { data: await invite.json() })).ok())
  }
  assert.ok((await react('👏')).ok())
  await guest.reload()
  const archived = options(guest, name)
  await archived.waitFor()
  assert.equal(await guest.locator('.cup-list-row .reaction').count(),0)
  await button(guest,'Turnierdetails für Feierabend-Cup').tap()
  await guest.locator('.cup-details .reaction[data-total="3"]').waitFor()
  await button(guest,'Schließen').tap()
  await checkStats(guest.locator(list).first(), { ...expected, reactions: 7 })
  assert.ok(await options(guest, 'Feierabend-Cup').evaluate(el => {
    const menu = el.getBoundingClientRect()
    const info = el.parentElement.querySelector('.list-details').getBoundingClientRect()
    return menu.width >= 44 && menu.height >= 44 && menu.left >= info.right
  }), 'The options button stays accessible beside the details button')
  await checkStats(guest.locator(list).last(), {
    participants: 4, games: 1, goals: 6, photos: 0, entries: 0, reactions: 0,
  })
  assert.ok(await archived.evaluate(el =>
    getComputedStyle(el).color === getComputedStyle(document.querySelector('.admin-controls.enabled')).color))
  await archived.tap()
  const sheet = guest.getByRole('dialog')
  await sheet.getByText(name, { exact: true }).waitFor()
  await button(sheet, 'Turnier löschen').waitFor()
  await button(sheet, 'Turnier fortsetzen').tap()
  await button(sheet, 'Fortsetzen').tap()
  await sheet.waitFor({ state: 'hidden' })
  assert.equal(new URL(guest.url()).hash, '#turniere')
  assert.equal((await read()).tournaments.find(t => t.id === 'archive').finished, false)
  assert.equal(await guest.getByRole('heading', { name: 'Beendet' }).count(), 0)
  await button(guest, 'Admin-Modus ausschalten').tap()
  await archived.waitFor({ state: 'hidden' })
  assert.equal(await guest.locator(list).count(), 0)
  await guest.getByRole('link', { name: /Abendrunde/ }).tap()
  await guest.waitForURL(url + '/#turnier/archive')
})
