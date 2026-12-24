// Run with `node test/batch.mjs`. The demo tournament lives in memory only.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function submit(dialog, label) {
  await button(dialog, label).click()
  await dialog.waitFor({ state: 'hidden' })
}

function closedMatches(round) {
  return round.matches.map(m => m.score || m.skipped ? m : { ...m, skipped: true, cancelled: true })
}

function checkBatch(rounds, original, count) {
  assert.equal(rounds.length, original.length + 1)
  assert.deepEqual(rounds.slice(0, -2), original.slice(0, -1))
  assert.equal(rounds.at(-2).id, original.at(-1).id)
  assert.deepEqual(rounds.at(-2).matches, closedMatches(original.at(-1)))
  const round = rounds.at(-1)
  assert.equal(round.sequential, true)
  assert.equal(round.matches.length, count)
  assert.equal(new Set(round.matches.map(m => m.id)).size, count)
  for (const match of round.matches) {
    assert.equal(match.a.length, 2)
    assert.equal(match.b.length, 2)
    assert.equal(new Set([...match.a, ...match.b]).size, 4)
  }
  return round
}

test('A mobile admin can draw, score and extend sequential rounds', async t => {
  const root = 'scratch/batch-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
  })
  const errors = []
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  const readState = async () => (await page.request.get(url + '/api/state')).json()
  const readRounds = async () => (await readState()).tournaments.find(tournament => tournament.id === 'demo-cup').rounds

  await page.goto(url + '/#admin/' + adminKey)
  await button(page, 'Neue Runde').waitFor()
  const original = await readRounds()
  assert.ok(original.at(-1).matches.some(m => !m.score && !m.skipped))
  await button(page, 'Neue Runde').tap()
  const dialog = page.getByRole('dialog')
  const count = dialog.getByRole('spinbutton', { name: /Spiele pro Runde/ })
  const format = dialog.getByLabel('Spielform', { exact: true })
  const pairs = dialog.locator('.pair')
  assert.equal(await count.inputValue(), '')
  assert.equal(await dialog.locator('input, select').first().getAttribute('id'), 'draw-count')
  for (const n of [5, 10, 20]) {
    await button(dialog, String(n)).tap()
    assert.equal(await count.inputValue(), String(n))
    assert.equal(await pairs.count(), n)
    assert.equal(await dialog.locator('.draw-total').textContent(), n + ' Spiele')
  }
  await button(dialog, 'Auto').tap()
  assert.equal(await count.inputValue(), '')
  for (const invalid of ['0', '2.5', '101']) {
    await count.fill(invalid)
    assert.ok(await button(dialog, 'Runde starten').isDisabled())
    assert.equal(await count.getAttribute('aria-invalid'), 'true')
  }
  await count.fill('6')
  assert.equal(await pairs.count(), 6)
  await format.selectOption('double')
  assert.equal(await pairs.count(), 6)
  // The cancelled reservation no longer counts as an appearance. The balanced
  // draw prioritizes the three players from that game in its next doubles.
  await count.clear()
  assert.equal(await pairs.count(), 1)
  const seats = await pairs.locator('select').evaluateAll(fields => fields.map(field => field.value))
  const unplayed = original.at(-1).matches.find(m => !m.score && !m.skipped)
  for (const id of [...unplayed.a, ...unplayed.b]) assert.ok(seats.includes(id))
  const strategy = dialog.getByLabel('Strategie', { exact: true })
  await strategy.selectOption('throughput')
  assert.equal(await pairs.count(), 2)
  await strategy.selectOption('balanced')
  await count.fill('6')
  assert.equal(await pairs.count(), 6)
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  // Previewing or changing the draw must not close the current round.
  assert.deepEqual(await readRounds(), original)
  await submit(dialog, 'Runde starten')
  const first = checkBatch(await readRounds(), original, 6)
  assert.ok(first.matches.every(m => m.score === null))
  assert.equal(await page.locator('.match-card .format.double').count(), 6)

  await button(page, 'Spiel 1 – Ergebnis eintragen').tap()
  await button(dialog, '5:2').tap()
  await submit(dialog, '5:2 speichern')
  const locked = (await readRounds()).at(-1).matches[0]
  assert.equal(locked.id, first.matches[0].id)
  assert.deepEqual(locked.score, [5, 2])
  await page.getByText('1 von 6 gespielt', { exact: true }).waitFor()
  await button(page, 'Nur offene (5)').tap()
  assert.equal(await page.locator('.match-card').count(), 5)
  assert.equal(await button(page, 'Spiel 1 – Ergebnis bearbeiten').count(), 0)
  await button(page, 'Alle anzeigen').tap()
  await button(page, 'Spiel 1 – Ergebnis bearbeiten').waitFor()

  await button(page, 'Paarungen bearbeiten').click()
  assert.equal(await count.inputValue(), '6')
  assert.equal(await format.inputValue(), 'double')
  await count.fill('8')
  assert.equal(await pairs.count(), 8)
  assert.equal(await pairs.first().locator('select').count(), 0)
  // Reusing a locked participant in another game must not swap the scored teams.
  const pick = dialog.getByLabel('Spiel 2, Seite a, Spieler 1', { exact: true })
  const previous = await pick.inputValue()
  const player = locked.a.find(id => id !== previous)
  await pick.selectOption(player)
  await submit(dialog, 'Speichern')
  const edited = checkBatch(await readRounds(), original, 8)
  assert.equal(edited.id, first.id)
  assert.deepEqual(edited.matches[0], locked)
  assert.equal(edited.matches[1].a[0], player)
  assert.ok(edited.matches.slice(1).every(m => m.score === null))
  await page.reload()
  await button(page, 'Spiel 8 – Ergebnis eintragen').waitFor()
  await page.getByText('1 von 8 gespielt', { exact: true }).waitFor()
  assert.equal(await page.locator('.match-card .score').first().textContent(), '5:2')
  assert.equal(await page.locator('.open-match').count(), 7)

  // An explicit manual end keeps the completed result and cancels all remaining games.
  await button(page, 'Runde beenden').tap()
  await button(dialog, 'Runde beenden').waitFor()
  assert.deepEqual((await readRounds()).at(-1), edited)
  await submit(dialog, 'Runde beenden')
  const ended = (await readRounds()).at(-1)
  assert.equal(ended.id, edited.id)
  assert.equal(ended.ended, 'admin')
  assert.deepEqual(ended.matches, closedMatches(edited))
  assert.deepEqual(ended.matches[0], locked)
  await page.reload()
  const cards = page.locator('.match-card')
  await cards.getByText('Abgesagt', { exact: true }).nth(6).waitFor()
  assert.deepEqual((await readRounds()).at(-1), ended)
  assert.equal(await cards.count(), 8)
  assert.equal(await cards.first().locator('.score').textContent(), '5:2')
  assert.equal(await page.locator('.open-match').count(), 0)
  assert.equal(await page.getByRole('button', { name: /Ergebnis eintragen$/ }).count(), 0)

  // Twelve games between the same two players still constitute just one round.
  await page.setViewportSize({ width: 320, height: 640 })
  await button(page, 'Weitere Optionen').tap()
  await button(page, 'Dunkelmodus').tap()
  await button(page, 'Neues Turnier').tap()
  await dialog.getByLabel('Turniername').fill('Zweikampf')
  for (const name of ['Anna Fischer', 'Jonas Weber']) await dialog.getByText(name, { exact: true }).click()
  await button(dialog, 'Zur Auslosung').click()
  assert.equal(await count.inputValue(), '')
  assert.equal(await pairs.count(), 1)
  await count.fill('12')
  assert.equal(await pairs.count(), 12)
  assert.equal(await dialog.locator('.draw-total').textContent(), '12 Spiele')
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  await pairs.last().scrollIntoViewIfNeeded()
  await button(dialog, 'Zur Anzahl der Spiele').tap()
  assert.ok(await count.evaluate(el => document.activeElement === el && el.getBoundingClientRect().top > 0))
  await submit(dialog, 'Turnier starten')
  await page.getByText('0 von 12 gespielt', { exact: true }).waitFor()
  const duel = state => state.tournaments.find(tournament => tournament.name === 'Zweikampf')
  const cup = duel(await readState())
  assert.equal(cup.players.length, 2)
  assert.equal(cup.rounds.length, 1)
  assert.equal(cup.rounds[0].sequential, true)
  assert.equal(cup.rounds[0].matches.length, 12)
  for (const m of cup.rounds[0].matches) assert.deepEqual([...m.a, ...m.b].sort(), [...cup.players].sort())
  for (const n of [1, 2]) {
    await button(page, 'Spiel ' + n + ' – Ergebnis eintragen').tap()
    await button(dialog, '1:5').tap()
    await submit(dialog, '1:5 speichern')
  }

  // A grouped rolling round can appear in the manual history after a mode switch.
  const saved = await readState()
  const prior = duel(saved).rounds[0]
  prior.rolling = true
  const saveState = async data => {
    const response = await page.request.put(url + '/api/state', { data })
    assert.ok(response.ok(), await response.text())
    await page.reload()
  }
  await saveState(saved)
  await button(page, 'Paarungen bearbeiten').click()
  assert.ok(await button(dialog, 'Auto').isDisabled())
  await count.clear()
  assert.ok(await button(dialog, 'Speichern').isDisabled())
  await count.fill('9')
  assert.equal(await pairs.count(), 9)
  await submit(dialog, 'Speichern')
  const updated = await readState()
  const round = duel(updated).rounds[0]
  assert.equal(round.rolling, true)
  assert.deepEqual(round.matches.slice(0, 2), prior.matches.slice(0, 2))
  assert.equal(round.matches.length, 9)
  while (round.matches.length < 101) round.matches.push({ ...round.matches[2], id: crypto.randomUUID() })
  await saveState(updated)
  await button(page, 'Spiel 101 – Ergebnis eintragen').waitFor()
  assert.equal(await button(page, 'Paarungen bearbeiten').count(), 0)
  assert.deepEqual(errors, [])
})
