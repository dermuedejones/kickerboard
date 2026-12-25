import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })

test('Keyboard artwork upload, guest registration from closed events and concurrent profile edits', async t => {
  const root = 'scratch/profile-access-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const admin = await browser.newPage({ baseURL })
  const guest = await browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 320, height: 640 } })
  for (const page of [admin, guest]) page.setDefaultTimeout(10000)
  const read = async () => (await admin.request.get('/api/state')).json()
  assert.ok((await admin.request.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const data = await read()
  const { date, players } = data.tournaments[0]
  const cup = { date, players: [], rounds: [], registration: true, finished: false, kind: 'day' }
  data.tournaments.push(
    { ...cup, id: 'closed', name: 'Geschlossene Runde', registration: false },
    { ...cup, id: 'past', name: 'Vorjahresfinale', finished: true, players: players.slice(0, 2),
      rounds: [{ id: 'final', date, matches: [{ id: 'game', a: [players[0]], b: [players[1]], score: [5, 2] }] }] },
    { ...cup, id: 'one', name: 'Sommerpokal' }, { ...cup, id: 'two', name: 'Abendrunde' },
  )
  assert.ok((await admin.request.put('/api/state', { data })).ok())

  await admin.bringToFront()
  await admin.goto('/#turnier/closed')
  await button(admin, 'Turnieroptionen').click()
  await button(admin, 'Turnier & Spielplanung').click()
  await admin.getByText('Beschreibung & Turnierbild', { exact: true }).press('Enter')
  await admin.getByLabel('Beschreibung (optional)').press('Tab')
  const upload = button(admin, 'Foto hochladen')
  assert.ok(await upload.evaluate(el => el === document.activeElement))
  const chooser = admin.waitForEvent('filechooser')
  await upload.press('Enter')
  await (await chooser).setFiles('public/images/anna.jpg')
  await admin.getByAltText('Turnierbild', { exact: true }).waitFor()
  await button(admin, 'Speichern').click()
  await admin.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.match((await read()).tournaments.find(t => t.id === 'closed').image, /^data:image\/jpeg;base64,/)

  await guest.bringToFront()
  const dialog = guest.getByRole('dialog')
  const picker = dialog.getByRole('combobox', { name: 'Turnier auswählen' })
  for (const id of ['one', 'past', 'closed']) {
    await guest.goto('/#turnier/' + id)
    await guest.getByRole('heading', { name: data.tournaments.find(t => t.id === id).name }).waitFor()
    await button(guest, 'Mein Profil').tap()
    await button(dialog, 'Registrieren').waitFor()
    if (id === 'one') assert.equal(await picker.count(), 0)
    else {
      assert.equal(await picker.inputValue(), 'one')
      assert.deepEqual(await picker.locator('option').evaluateAll(list => list.map(o => o.value)), ['one', 'two', 'demo-cup'])
    }
    if (id !== 'closed') await button(dialog, 'Abbrechen').tap()
  }
  await picker.selectOption('two')
  await dialog.getByText(/nimm an „Abendrunde“ teil/).waitFor()
  await button(dialog, 'Registrieren').tap()
  await dialog.getByLabel('Benutzername', { exact: true }).fill('Robin Baum')
  await button(dialog, 'Registrieren').tap()
  await guest.waitForURL('**/#turnier/two')
  await guest.locator('.profile-btn[data-enrolled="true"]').waitFor()
  const result = await read()
  const player = result.players.find(p => p.name === 'Robin Baum')
  assert.deepEqual(result.tournaments.filter(t => t.players.includes(player.id)).map(t => t.id), ['two'])

  // The admin can update this profile while the player is still editing it.
  const nickname = dialog.getByLabel('Spitzname (optional)')
  await button(guest, 'Spielermenü').tap()
  await button(guest, 'Mein Profil').tap()
  await nickname.fill('Fuchs')
  player.image = '/images/anna.jpg'
  assert.ok((await admin.request.put('/api/state', { data: result })).ok())
  await button(dialog, 'Speichern').tap()
  await dialog.waitFor({ state: 'hidden' })
  const latest = await read()
  const updated = latest.players.find(p => p.id === player.id)
  assert.equal(updated.image, player.image)
  assert.equal(updated.nickname, 'Fuchs')

  await button(guest, 'Spielermenü').tap()
  await button(guest, 'Mein Profil').tap()
  await nickname.fill('Falkenauge')
  updated.nickname = 'Eule'
  assert.ok((await admin.request.put('/api/state', { data: latest })).ok())
  await button(dialog, 'Speichern').tap()
  await dialog.getByRole('alert').filter({ hasText: /Spitzname.*geändert/ }).waitFor()
  assert.equal(await nickname.inputValue(), 'Falkenauge')
  assert.equal((await read()).players.find(p => p.id === player.id).nickname, 'Eule')
})
