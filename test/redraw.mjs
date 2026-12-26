// Run with `node test/redraw.mjs`. Both devices share an in-memory tournament.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })
const redraw = page => button(page, 'Warteschlange neu auslosen')
const pending = cup => cup.rounds[0].matches.filter(m => !m.score && !m.skipped)

async function submit(dialog, label) {
  await button(dialog, label).tap()
  await dialog.waitFor({ state: 'hidden' })
}

test('Only admins can redraw the queue for a late arrival, keeping the score and optional first pairing', async t => {
  const root = 'scratch/redraw-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const errors = []
  async function mobile() {
    const page = await browser.newPage({
      isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
    })
    page.setDefaultTimeout(10000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
    await page.route('**/*', route => route.request().url().startsWith(url + '/') ? route.continue() : route.abort())
    return page
  }
  const admin = await mobile()
  const phone = await mobile()
  const dialog = admin.getByRole('dialog')
  const read = async () => (await admin.request.get(url + '/api/state')).json()
  const keep = dialog.getByRole('checkbox', { name: /Erstes Spiel behalten/ })

  await admin.goto(url + '/#admin/' + adminKey)
  await button(admin, 'Neues Turnier').tap()
  await field(dialog, 'Turniername').fill('Spätstarter-Cup')
  await dialog.getByRole('switch', { name: 'Anmeldung öffnen', exact: true }).tap()
  await dialog.locator('summary').filter({ hasText: 'Spielplanung' }).tap()
  await field(dialog, 'Spielplanung').selectOption('rolling')
  await field(dialog, 'Strategie').selectOption('throughput')
  await field(dialog, 'Standard-Spielform').selectOption('auto')
  await field(dialog, 'Vorschau').fill('3')
  for (const name of ['Ada', 'Ben']) {
    await field(dialog, 'Spielername').fill(name)
    await button(dialog, 'Name hinzufügen').tap()
  }
  await submit(dialog, 'Turnier erstellen')
  await button(admin, 'Runde starten').tap()
  await button(admin, 'Spiel 1 – Ergebnis eintragen').tap()
  await button(dialog, '5:2').tap()
  await submit(dialog, '5:2 speichern')
  const original = (await read()).tournaments[0]
  const result = original.rounds[0].matches[0]
  assert.deepEqual(result.score, [5, 2])
  assert.ok(result.playedAt)
  assert.equal(pending(original).length, 3)
  assert.ok(pending(original).every(m => m.a.length === 1 && m.b.length === 1))

  await phone.goto(admin.url())
  await button(phone, 'Mitspielen').waitFor()
  assert.equal(await redraw(phone).count(), 0)
  await button(phone, 'Mitspielen').tap()
  const registration = phone.getByRole('dialog')
  await button(registration, 'Registrieren').tap()
  await field(registration, 'Benutzername').fill('Cem')
  await submit(registration, 'Registrieren')
  await phone.locator('.profile-btn[data-enrolled="true"]').waitFor()
  assert.equal(await redraw(phone).count(), 0)
  await admin.locator('tbody [title="Cem"]').waitFor()
  const joined = await read()
  const lateId = joined.players.find(p => p.name === 'Cem').id
  assert.deepEqual(joined.tournaments[0].rounds, original.rounds)
  assert.equal(await phone.getByRole('button', { name: /Ergebnis eintragen$/ }).count(), 0)

  // Merely opening the dialog and changing the option must not modify the draw.
  await redraw(admin).tap()
  assert.equal(await keep.isChecked(), false)
  await keep.check()
  await submit(dialog, 'Abbrechen')
  assert.deepEqual(await read(), joined)

  function verify(cup, preserved) {
    assert.equal(cup.rounds.length, 1)
    assert.equal(cup.rounds[0].id, original.rounds[0].id)
    assert.deepEqual(cup.rounds[0].matches.filter(m => m.score), [result])
    const unplayed = pending(cup)
    assert.equal(unplayed.length, 3)
    if (preserved) assert.deepEqual(unplayed[0], pending(original)[0])
    for (const match of unplayed.slice(preserved ? 1 : 0)) {
      const ids = [...match.a, ...match.b]
      assert.equal(ids.length, 3)
      assert.equal(new Set(ids).size, 3)
      assert.ok(ids.includes(lateId))
    }
  }

  // Keep the pairing already at the table, and redraw the other two slots.
  await redraw(admin).tap()
  assert.equal(await keep.isChecked(), false)
  await keep.check()
  await submit(dialog, 'Neu auslosen')
  const running = (await read()).tournaments[0]
  verify(running, true)
  assert.equal(running.queue.running, true)
  assert.equal(running.queue.startedAt, original.queue.startedAt)
  assert.equal(await admin.locator('.open-match .format.single').count(), 1)
  await phone.locator('.open-match .format.mixed').nth(1).waitFor()
  assert.equal(await phone.getByRole('button', { name: /Ergebnis eintragen$/ }).count(), 2)

  // The default redraw replaces all eligible pairings without resuming the timer.
  await button(admin, 'Pausieren').tap()
  await button(admin, 'Fortsetzen').waitFor()
  const paused = (await read()).tournaments[0]
  await redraw(admin).tap()
  assert.equal(await keep.isChecked(), false)
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  await submit(dialog, 'Neu auslosen')
  const redrawn = (await read()).tournaments[0]
  verify(redrawn, false)
  assert.equal(redrawn.queue.running, false)
  assert.equal(redrawn.queue.pausedAt, paused.queue.pausedAt)
  await phone.locator('.open-match .format.mixed').nth(2).waitFor()
  assert.equal(await phone.getByRole('button', { name: /Ergebnis eintragen$/ }).count(), 3)
  assert.equal(await redraw(phone).count(), 0)
  await admin.reload()
  await button(admin, 'Fortsetzen').waitFor()
  assert.equal(await admin.locator('.open-match .format.mixed').count(), 3)
  assert.deepEqual((await read()).tournaments[0], redrawn)
  for (const page of [admin, phone]) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
  }
  assert.deepEqual(errors, [])
})
