// Run with `node test/rolling.mjs`. All tournament data stays in memory.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })

async function submit(dialog, label) {
  await button(dialog, label).tap()
  await dialog.waitFor({ state: 'hidden' })
}

async function scoreFirstOpen(page, goals) {
  await page.getByRole('button', { name: /Ergebnis eintragen$/ }).first().tap()
  const dialog = page.getByRole('dialog')
  await button(dialog, '5:' + goals).tap()
  await submit(dialog, '5:' + goals + ' speichern')
}

async function checkWidth(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
}

async function checkHistory(page) {
  await button(page, 'Alle Spiele').tap()
  const rows = page.locator('.games-table tbody tr')
  await rows.first().waitFor()
  const status = field(page, 'Spielstatus')
  for (const [value, first, second] of [['all', 5, 4], ['played', 2, 1], ['cancelled', 3, 0], ['skipped', 0, 0], ['pending', 0, 3]]) {
    await status.selectOption(value)
    assert.equal(await rows.count(), first + second)
    assert.equal(await rows.filter({ hasText: 'Runde 1' }).count(), first)
    assert.equal(await rows.filter({ hasText: 'Runde 2' }).count(), second)
    if (value === 'cancelled') {
      assert.equal(await rows.getByText('Abgesagt', { exact: true }).count(), 3)
      assert.equal(await rows.locator('.result-button').count(), 0)
    }
  }
  const rounds = field(page, 'Nach Runde filtern')
  await status.selectOption('played')
  await rounds.selectOption({label:'Runde 1'})
  assert.equal(await rows.count(),2)
  await rounds.selectOption({label:'Runde 2'})
  assert.equal(await rows.count(),1)
  await rounds.selectOption('')
  await checkWidth(page)
  await button(page, 'Spielplan').tap()
}

test('A mobile admin can pause, resume, end and convert rolling rounds while retaining the complete history', async t => {
  const root = 'scratch/rolling-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, root, adminKey })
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
  const dialog = page.getByRole('dialog')
  const readCup = async () => (await (await page.request.get(url + '/api/state')).json()).tournaments[0]
  async function checkPlan(groupSizes, open, running) {
    const cup = await readCup()
    assert.equal(cup.queue.mode, 'rolling')
    assert.equal(cup.queue.running, running)
    assert.deepEqual(cup.rounds.map(r => r.matches.length), groupSizes)
    const games = cup.rounds.flatMap(r => r.matches)
    assert.equal(new Set(games.map(m => m.id)).size, games.length)
    assert.equal(games.filter(m => !m.score && !m.skipped).length, open)
    for (const m of games) {
      assert.equal(m.a.length, 2)
      assert.equal(m.b.length, 2)
      assert.equal(new Set([...m.a, ...m.b]).size, 4)
    }
    assert.equal(await page.locator('.open-match .format.double').count(), open)
    await checkWidth(page)
    return cup.rounds
  }

  await page.goto(url + '/#admin/' + adminKey)
  await button(page, 'Neues Turnier').tap()
  await field(dialog, 'Turniername').fill('Flutlicht-Cup')
  await dialog.locator('summary').filter({ hasText: 'Spielplanung' }).tap()
  await field(dialog, 'Spielplanung').selectOption('rolling')
  await field(dialog, 'Standard-Spielform').selectOption('double')
  await field(dialog, 'Vorschau').fill('3')
  for (const name of ['Ada', 'Ben', 'Cem', 'Dora']) {
    await field(dialog, 'Spielername').fill(name)
    await button(dialog, 'Name hinzufügen').tap()
  }
  await submit(dialog, 'Turnier erstellen')
  await button(page, 'Runde starten').waitFor()
  await checkPlan([], 0, false)
  await button(page, 'Runde starten').tap()
  await button(page, 'Pausieren').waitFor()
  const [first] = await checkPlan([3], 3, true)
  await scoreFirstOpen(page, 2)
  const [refilled] = await checkPlan([4], 3, true)
  assert.equal(refilled.id, first.id)
  assert.deepEqual(refilled.matches[0].score, [5, 2])
  assert.deepEqual(refilled.matches.slice(1, 3), first.matches.slice(1))

  // A paused round keeps accepting results without generating more pairings.
  await button(page, 'Pausieren').tap()
  await button(page, 'Fortsetzen').waitFor()
  await scoreFirstOpen(page, 3)
  const [paused] = await checkPlan([4], 2, false)
  assert.equal(paused.id, first.id)
  assert.deepEqual(paused.matches[1].score, [5, 3])
  await page.reload()
  await button(page, 'Fortsetzen').waitFor()
  assert.deepEqual(await checkPlan([4], 2, false), [paused])
  await button(page, 'Fortsetzen').tap()
  await button(page, 'Pausieren').waitFor()
  const [resumed] = await checkPlan([5], 3, true)
  assert.equal(resumed.id, first.id)
  assert.deepEqual(resumed.matches.slice(0, 4), paused.matches)

  await button(page, 'Runde beenden').tap()
  await submit(dialog, 'Runde beenden')
  await button(page, 'Runde starten').waitFor()
  const [ended] = await checkPlan([5], 0, false)
  assert.equal(ended.ended, 'admin')
  assert.deepEqual(ended.matches.slice(0, 2), resumed.matches.slice(0, 2))
  assert.deepEqual(ended.matches.slice(2), resumed.matches.slice(2).map(m => ({ ...m, skipped: true, cancelled: true })))
  await button(page, 'Runde starten').tap()
  await button(page, 'Pausieren').waitFor()
  const [previous, second] = await checkPlan([5, 3], 3, true)
  assert.deepEqual(previous, ended)
  assert.notEqual(second.id, first.id)
  await scoreFirstOpen(page, 1)
  const rolling = await checkPlan([5, 4], 3, true)
  assert.deepEqual(rolling[0], ended)
  assert.deepEqual(rolling[1].matches[0].score, [5, 1])
  await checkHistory(page)

  // Switching modes must preserve round identity, open games and scores together.
  await button(page, 'Spielplanung').tap()
  await field(dialog, 'Spielplanung').selectOption('manual')
  await submit(dialog, 'Speichern')
  const selector = field(page, 'Runde auswählen')
  await selector.waitFor({ state: 'attached' })
  await page.reload()
  await button(page, 'Vorherige Runde').waitFor()
  const manual = await readCup()
  assert.equal(manual.queue.mode, 'manual')
  assert.equal(manual.queue.running, false)
  assert.deepEqual(manual.rounds.map(r => r.id), rolling.map(r => r.id))
  assert.deepEqual(manual.rounds.map(r => r.matches), rolling.map(r => r.matches))
  assert.equal(await selector.locator('option').count(), 2)
  assert.equal(await selector.inputValue(), '1')
  assert.equal(await page.locator('.match-card').count(), 4)
  assert.equal(await page.locator('.open-match').count(), 3)
  assert.equal(await page.locator('.match-card .score').first().textContent(), '5:1')
  await button(page, 'Vorherige Runde').tap()
  assert.equal(await selector.inputValue(), '0')
  assert.equal(await page.locator('.match-card').count(), 5)
  assert.equal(await page.locator('.match-card').getByText('Abgesagt', { exact: true }).count(), 3)
  assert.equal(await page.locator('.open-match').count(), 0)
  assert.equal(await page.getByRole('button', { name: /Ergebnis eintragen$/ }).count(), 0)
  await button(page, 'Nächste Runde').tap()
  await checkHistory(page)
  await scoreFirstOpen(page, 4)
  const final = await readCup()
  assert.deepEqual(final.rounds.map(r => r.matches.length), [5, 4])
  assert.deepEqual(final.rounds[1].matches[1].score, [5, 4])
  assert.equal(await page.locator('.open-match').count(), 2)
  await checkWidth(page)

  // Old backups have one undated-by-session record per game. Merge only the
  // selected consecutive range, preserving the neighboring singletons.
  const legacy = await (await page.request.get(url + '/api/state')).json()
  const cup = legacy.tournaments[0]
  cup.queue.mode = 'rolling'
  const records = cup.rounds.flatMap(r => r.matches.map(m => ({id:crypto.randomUUID(),date:r.date,matches:[m]})))
  cup.rounds = records
  assert.equal((await page.request.put(url+'/api/state',{data:legacy})).status(),200)
  await page.reload()
  await button(page, 'Spielplanung').tap()
  await field(dialog, 'Spielplanung').selectOption('manual')
  await dialog.getByText('Ältere Runden zusammenfassen').tap()
  await field(dialog,'Von Runde').fill('2')
  await field(dialog,'Bis Runde').fill('5')
  await submit(dialog,'Speichern')
  const migrated = await readCup()
  assert.deepEqual(migrated.rounds.map(r=>r.matches.length),[1,4,1,1,1,1])
  assert.deepEqual(migrated.rounds.flatMap(r=>r.matches), records.flatMap(r=>r.matches))
  assert.equal(migrated.rounds[1].rolling,true)
  assert.deepEqual(errors, [])
})
