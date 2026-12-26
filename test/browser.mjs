// Run with `node test/browser.mjs` from the project root. No data or demo games are reused.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, label) => page.getByLabel(label, { exact: true })
const rows = page => page.locator('tbody tr')

async function checkWidth(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflow <= 0, 'Horizontal overflow of ' + overflow + ' px on ' + page.url())
}

async function addPlayer(page, name) {
  await field(page, 'Spielername').fill(name)
  await button(page, 'Name hinzufügen').click()
}

async function submit(page, text) {
  await button(page, text).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}

async function checkPhoneTotal(phone, total) {
  await button(phone, 'Turnierdetails').tap()
  const games = phone.getByRole('dialog').locator('[data-stat="games"]')
  await games.getByText('Spiele', { exact: true }).waitFor()
  await games.getByText(String(total), { exact: true }).waitFor()
  await submit(phone, 'Schließen')
}

async function score(page, losingSide, goals) {
  await button(page, 'Spiel 1 – Ergebnis eintragen').click()
  assert.ok(await button(page, 'Speichern').isDisabled())
  const result = losingSide === 1 ? goals + ':5' : '5:' + goals
  const choice = button(page.getByRole('dialog'), result)
  if (await page.evaluate(() => navigator.maxTouchPoints)) await choice.tap()
  else await choice.click()
  assert.equal(await choice.getAttribute('aria-pressed'), 'true')
  await submit(page, result + ' speichern')
}

async function startTestServer(t) {
  const root = 'scratch/smoke-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  return { browser, url, adminKey }
}

test('A 320 px phone can preview all ten results before saving or removing a score', async t => {
  const { browser, url, adminKey } = await startTestServer(t)
  const phone = await browser.newPage({ baseURL: url, isMobile: true, hasTouch: true, viewport: { width: 320, height: 568 } })
  phone.setDefaultTimeout(8000)
  assert.ok((await phone.request.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const read = async () => (await phone.request.get('/api/state')).json()
  const data = await read()
  const date = '2026-03-16'
  data.players = ['Alex Müller', 'Alex Wagner', 'MaximilianAlexanderSebastian'].map((name,i) => ({ id: 'p'+i, name, image: '' }))
  data.tournaments = [{
    id: 'cup', date, name: 'Testcup', kind: 'day', finished: false, players: ['p0','p1','p2'],
    rounds: [{ id: 'r1', date, matches: [{ id: 'm1', a: ['p0'], b: ['p1','p2'], score: null }] }],
  }]
  assert.ok((await phone.request.put('/api/state', { data })).ok())
  const stored = async () => (await read()).tournaments[0].rounds[0].matches[0].score
  await phone.goto('/#turnier/cup')
  const dialog = phone.getByRole('dialog')
  await button(phone, 'Spiel 1 – Ergebnis eintragen').tap()
  await dialog.getByText('Runde 1 · Spiel 1 · Einzel gegen Doppel').waitFor()
  assert.ok(await button(dialog, 'Speichern').isDisabled())
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && Math.round(el.getBoundingClientRect().bottom) === innerHeight))
  const entryMode = dialog.getByRole('group', {name:'Ergebniseingabe'})
  assert.equal(await button(entryMode, 'Endstand').getAttribute('aria-pressed'),'true')
  assert.ok(await button(entryMode, 'Live zählen').isEnabled())
  const groups = dialog.locator('fieldset')
  assert.deepEqual(await groups.locator('legend').allTextContents(), ['Alex Müller gewinnt', 'Alex Wagner & MaximilianAlexanderSebastian gewinnen'])
  const options = ['5:0','5:1','5:2','5:3','5:4','0:5','1:5','2:5','3:5','4:5']
  assert.deepEqual(await groups.getByRole('button').allTextContents(), options)
  for (const option of options) {
    await button(dialog, option).tap()
    assert.deepEqual(await groups.getByRole('button', { pressed: true }).allTextContents(), [option])
    assert.equal(await dialog.locator('output').textContent(), option)
    assert.ok(await button(dialog, option + ' speichern').isEnabled())
  }
  assert.equal(await stored(), null)
  await submit(phone, '4:5 speichern')
  assert.deepEqual(await stored(), [4,5])
  await button(phone, 'Spiel 1 – Ergebnis bearbeiten').tap()
  assert.equal(await button(dialog, '4:5').getAttribute('aria-pressed'), 'true')
  await button(dialog, 'Ergebnis entfernen').tap()
  await dialog.getByText('Ergebnis entfernen?').waitFor()
  assert.deepEqual(await stored(), [4,5])
  await submit(phone, 'Entfernen')
  assert.equal(await stored(), null)
})

test('Manual and rolling tournaments shared between a phone and a desktop', async (t) => {
  const { browser, url, adminKey } = await startTestServer(t)
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const phone = await browser.newPage({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
  })
  const errors = []
  function monitor(page) {
    page.setDefaultTimeout(12000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => {
      // Conditional polling returns 304 when the viewer already has the latest reactions.
      if (r.status()===304 && r.request().headers()['if-none-match']) return
      if (!r.ok()) errors.push(r.status() + ' ' + r.url())
    })
  }
  for (const page of [phone, desktop]) {
    monitor(page)
    await page.goto(url + '/#admin/' + adminKey)
    await button(page, 'Neues Turnier').waitFor()
    assert.equal(new URL(page.url()).hash, '')
  }

  await button(desktop, 'Neues Turnier').click()
  await field(desktop, 'Turniername').fill('Frühlingsrunde')
  await field(desktop, 'Datum').fill('2025-03-16')
  await addPlayer(desktop, 'Ada')
  assert.ok(await button(desktop, 'Turnier erstellen').isDisabled())
  await addPlayer(desktop, 'Ben')
  await button(desktop, 'Zur Auslosung').click()
  assert.equal(await field(desktop, 'Spielform').inputValue(), 'auto')
  await submit(desktop, 'Turnier starten')
  await phone.getByRole('heading', { name: 'Frühlingsrunde' }).waitFor()
  await checkWidth(phone)
  await checkWidth(desktop)
  assert.equal(await rows(phone).count(), 2)
  await phone.locator('.format.single').waitFor()
  await button(desktop, 'Tabelle vergrößern').click()
  await score(phone, 2, 4)
  await desktop.getByRole('dialog').getByText('1016', { exact: true }).waitFor()
  await button(desktop, 'Schließen').click()
  assert.equal(await desktop.locator('.score').textContent(), '5:4')

  await button(desktop.locator('.board-tools'), 'Spieler hinzufügen').click()
  await addPlayer(desktop, 'Cem')
  await submit(desktop, 'Hinzufügen')
  assert.equal(await rows(desktop).count(), 3)
  assert.equal(await desktop.locator('.score').textContent(), '5:4')
  await button(desktop, 'Neue Runde').click()
  await field(desktop, 'Spielform').selectOption('single')
  await desktop.getByText(/^Pause ·/).waitFor()
  await field(desktop, 'Spielform').selectOption('auto')
  // Set a known solo player regardless of the random draw, exercising manual swaps.
  await field(desktop, 'Spiel 1, Seite a, Spieler 1').selectOption({ label: 'Cem' })
  await submit(desktop, 'Runde starten')
  await phone.locator('.format.mixed').waitFor()
  await checkWidth(phone)
  assert.equal(await rows(phone).count(), 3)
  await score(desktop, 1, 0)
  await phone.locator('.scored').waitFor()
  assert.equal(await phone.locator('.score').textContent(), '0:5')
  await checkPhoneTotal(phone, 2)

  await phone.getByRole('link', { name: 'Zur Rangliste' }).click()
  await phone.locator('.ranking-panel').waitFor()
  assert.equal(await field(phone, 'Turnier filtern').locator(':checked').textContent(), 'Frühlingsrunde')
  assert.equal(await rows(phone).count(), 3)
  await button(phone, 'Einzel').click()
  assert.equal(await rows(phone).count(), 3)
  assert.deepEqual(await rows(phone).locator('td:nth-child(3)').allTextContents(), ['1','1','1'])
  await button(phone, 'Doppel').click()
  assert.deepEqual((await rows(phone).locator('.person span:last-child').allTextContents()).sort(), ['Ada', 'Ben'])
  assert.deepEqual(await rows(phone).locator('td:last-child').allTextContents(), ['1016', '1016'])
  await field(phone, 'Jahr').selectOption('2025')
  await field(phone, 'Jahresverlauf').selectOption('2')
  await phone.getByText('Keine Ergebnisse', { exact: true }).waitFor()
  await field(phone, 'Jahresverlauf').selectOption('3')
  await checkWidth(phone)
  assert.equal(await rows(phone).count(), 2)

  await button(phone, 'Turnierwertung').click()
  await phone.getByRole('spinbutton', { name: /Einzel gegen Doppel/ }).fill('50')
  await submit(phone, 'Speichern')
  assert.deepEqual(await rows(phone).locator('td:last-child').allTextContents(), ['1008', '1008'])
  await phone.getByRole('link', { name: 'Spieler', exact: true }).click()
  await phone.getByRole('button', { name: /Cem/ }).click()
  await field(phone, 'Spielerfoto').setInputFiles('public/images/anna.jpg')
  await button(phone, 'Foto ändern').waitFor()
  await submit(phone, 'Speichern')
  await desktop.locator('tbody [title="Cem"] img').waitFor()

  await button(phone, 'Spieler anlegen').click()
  await field(phone, 'Name').fill('Dora')
  await submit(phone, 'Speichern')
  await checkWidth(phone)
  await phone.getByRole('link', { name: 'Turniere', exact: true }).click()
  await phone.getByRole('heading', { name: 'Frühlingsrunde', exact: true }).waitFor()
  await button(phone, 'Turnieroptionen').click()
  await button(phone.getByRole('dialog'), 'Spieler hinzufügen').click()
  await phone.getByRole('dialog').getByText('Dora', { exact: true }).click()
  await submit(phone, 'Hinzufügen')
  await button(phone, 'Neue Runde').click()
  await field(phone, 'Spielform').selectOption('double')
  await submit(phone, 'Runde starten')
  await phone.locator('.format.double').waitFor()
  await checkWidth(phone)
  await score(phone, 1, 3)
  await desktop.getByText('3 Spiele', { exact: true }).waitFor()
  assert.equal(await desktop.locator('.score').textContent(), '3:5')

  // Both devices open the same round before either submits its result.
  await button(desktop, 'Neue Runde').click()
  await field(desktop, 'Spielform').selectOption('single')
  // Dora and Cem have fewer appearances. Balancing gives them a catch-up
  // match, whereas maximizing participation fields both pairs.
  assert.equal(await desktop.locator('.pair').count(), 1)
  await field(desktop, 'Strategie').selectOption('throughput')
  assert.equal(await desktop.locator('.pair').count(), 2)
  await submit(desktop, 'Runde starten')
  await button(phone, 'Spiel 2 – Ergebnis eintragen').click()
  await button(desktop, 'Spiel 1 – Ergebnis eintragen').click()
  await button(phone.getByRole('dialog'), '2:5').click()
  await button(desktop.getByRole('dialog'), '5:3').click()
  await Promise.all([submit(phone, '2:5 speichern'), submit(desktop, '5:3 speichern')])
  for (const page of [phone, desktop]) {
    await page.locator('.scored').nth(1).waitFor()
    assert.deepEqual(await page.locator('.score').allTextContents(), ['5:3','2:5'])
  }
  await checkPhoneTotal(phone, 5)
  await desktop.getByText('5 Spiele', { exact: true }).waitFor()

  await button(desktop, 'Turnieroptionen').click()
  await button(desktop, 'Turnier beenden').click()
  await submit(desktop, 'Beenden')
  await desktop.reload()
  await desktop.getByRole('heading', { name: 'Abschlusstabelle' }).waitFor()
  assert.equal(await rows(desktop).count(), 4)
  await button(desktop, 'Einstellungen').click()
  await button(desktop, 'Datensicherung').click()
  const download = desktop.waitForEvent('download')
  await button(desktop, 'Sicherung herunterladen').click()
  const backupPath = await (await download).path()
  await desktop.keyboard.press('Escape')
  await button(desktop, 'Turnieroptionen').click()
  await button(desktop, 'Turnier löschen').click()
  await submit(desktop, 'Löschen')
  await button(desktop, 'Turnier anlegen').waitFor()
  await button(desktop, 'Einstellungen').click()
  await button(desktop, 'Datensicherung').click()
  await field(desktop, 'Sicherungsdatei').setInputFiles(backupPath)
  await button(desktop, 'Daten ersetzen').waitFor()
  assert.ok(await button(desktop, 'Daten ersetzen').isDisabled())
  await desktop.getByRole('checkbox').check()
  await submit(desktop, 'Daten ersetzen')
  await desktop.getByRole('link', {name:/Frühlingsrunde/}).click()
  await desktop.getByRole('heading', { name: 'Abschlusstabelle' }).waitFor()
  await desktop.locator('tbody [title="Cem"] img').waitFor()
  assert.deepEqual(await desktop.locator('.score').allTextContents(), ['5:3','2:5'])

  // Open a second tournament with a rolling queue and public self-registration.
  await button(desktop, 'Neues Turnier').click()
  await field(desktop, 'Turniername').fill('Offene Runde')
  const setup = desktop.getByRole('dialog')
  await setup.getByRole('switch', { name: 'Anmeldung öffnen', exact: true }).click()
  await setup.locator('summary').filter({ hasText: 'Spielplanung' }).click()
  await field(setup, 'Spielplanung').selectOption('rolling')
  assert.equal(await field(setup, 'Vorschau').inputValue(), '5')
  await field(setup, 'Strategie').selectOption('throughput')
  for (const name of ['Ada', 'Ben']) await setup.getByText(name, { exact: true }).click()
  await submit(desktop, 'Turnier erstellen')
  await desktop.getByRole('heading', { name: 'Offene Runde' }).waitFor()
  await button(desktop, 'Runde starten').waitFor()

  const guest = await browser.newPage({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
  })
  monitor(guest)
  await guest.goto(desktop.url())
  await button(guest, 'Mitspielen').waitFor()
  assert.equal(await button(guest, 'Neues Turnier').count(), 0)
  await button(guest, 'Mitspielen').click()
  await button(guest.getByRole('dialog'), 'Registrieren').click()
  await field(guest, 'Benutzername').fill('Eva')
  await field(guest, 'Spitzname (optional)').fill('Evi')
  await submit(guest, 'Registrieren')
  const options = button(guest, 'Weitere Optionen')
  await options.click()
  await button(guest, 'Dunkelmodus').click()
  await options.click()
  await button(guest, 'Hellmodus').waitFor()
  await guest.reload()
  await options.click()
  await button(guest, 'Hellmodus').waitFor()
  await options.click()
  await guest.locator('.profile-btn[data-enrolled="true"]').waitFor()
  await desktop.locator('tbody [title="Eva"]').waitFor()
  await button(desktop, 'Runde starten').click()
  const games = page => page.locator('.open-match')
  await games(guest).nth(4).waitFor()
  assert.equal(await games(desktop).count(), 5)
  assert.equal(await games(guest).count(), 5)
  await checkWidth(guest)
  await score(guest, 2, 1)
  await desktop.getByText('1 Spiel', { exact: true }).waitFor()
  for (const page of [guest, desktop]) assert.equal(await games(page).count(), 5)
  const state = await (await desktop.request.get(url + '/api/state')).json()
  const rolling = state.tournaments.find(tournament => tournament.name === 'Offene Runde')
  assert.equal(rolling.rounds.length, 1)
  assert.equal(rolling.rounds[0].matches.length, 6)
  assert.deepEqual(rolling.rounds[0].matches[0].score, [5, 1])

  // Pausing postpones the five games involving Evi. The remaining players
  // can keep playing, and only the two participants can enter these scores.
  const playerMenu = button(guest, 'Spielermenü')
  await playerMenu.tap()
  await button(guest, 'Pause starten').tap()
  await guest.locator('.profile-btn[data-paused="true"]').waitFor()
  assert.equal(await playerMenu.getAttribute('aria-expanded'), 'false')
  assert.equal(await games(guest).locator('.format.single').count(), 5)
  assert.equal(await guest.getByRole('button', { name: /Ergebnis eintragen/ }).count(), 0)
  await button(desktop, 'Alle Spiele').click()
  await field(desktop, 'Spielstatus').selectOption('postponed')
  const history = desktop.locator('.games-table tbody tr')
  await history.nth(4).waitFor()
  assert.equal(await history.count(), 5)
  await field(desktop, 'Nach Spieler filtern').selectOption({ label: 'Evi' })
  await field(desktop, 'Spielstatus').selectOption('played')
  assert.equal(await history.count(), 1)
  await field(desktop, 'Spielstatus').selectOption('postponed')
  await playerMenu.tap()
  await button(guest, 'Wieder mitspielen').tap()
  await games(guest).locator('.format.mixed').nth(4).waitFor()
  assert.equal(await playerMenu.getAttribute('aria-expanded'), 'false')
  assert.notEqual(await playerMenu.getAttribute('data-paused'), 'true')
  await desktop.getByText('Keine Spiele', { exact: true }).waitFor()
  await button(desktop, 'Spielplan').click()
  await button(desktop, 'Pausieren').click()
  await button(desktop, 'Fortsetzen').waitFor()
  assert.equal(await games(desktop).count(), 5)
  assert.deepEqual(errors, [])
})
