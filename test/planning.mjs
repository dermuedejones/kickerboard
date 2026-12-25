// Run with node test/planning.mjs. Uses only a temporary in-memory demo.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { queueDefaults } from '../src/schedule.ts'

test('Planning previews permanent effects, preserves drafts and repairs hidden limits on mobile', async t => {
  const root = 'scratch/planning-confirm-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({
    baseURL: 'http://127.0.0.1:' + server.address().port,
    isMobile: true, hasTouch: true, viewport: { width: 320, height: 640 },
  })
  page.setDefaultTimeout(8000)
  const api = page.request
  assert.ok((await api.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const read = async () => (await api.get('/api/state')).json()
  const state = await read()
  const [cup] = state.tournaments
  const [a, b, c, d] = cup.players
  const game = (id, x, y) => ({ id, a: [x], b: [y], score: null })
  const now = Date.now()
  cup.paused = [a]
  cup.queue = { ...queueDefaults, mode: 'rolling', format: 'single', window: 2, minutes: 45,
    roundId: 'active', startedAt: now - 180000, pausedAt: now }
  cup.rounds = [{ id: 'active', date: cup.date, rolling: true, sequential: true, matches: [
    { ...game('played', a, b), score: [5, 1] }, game('wait1', a, b), game('wait2', a, c),
    game('open1', b, c), game('open2', b, d), { ...game('old', a, d), skipped: true },
  ] }]
  assert.equal((await api.put('/api/state', { data: state })).status(), 200)
  const before = await read()
  const dialog = page.getByRole('dialog')
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => dialog.getByLabel(name, { exact: true })
  const mode = value => field('Spielplanung').selectOption(value)
  const preview = async () => {
    await button('Speichern').tap()
    await page.getByRole('dialog', { name: 'Spielplanung ändern?' }).waitFor()
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
    return dialog.getByRole('alert').innerText()
  }
  await page.goto('/#turnier/' + cup.id)
  await button('Spielplanung').tap()
  await field('Turniername').fill('Neuer Name')
  await field('Minuten').fill('')
  await field('Vorschau').fill('51')
  await field('Spiellimit').fill('2.5')
  assert.ok(await button('Speichern').isDisabled())
  await mode('manual')
  assert.ok(await button('Speichern').isEnabled())
  await mode('rolling')
  assert.equal(await field('Minuten').inputValue(), '45')
  assert.equal(await field('Vorschau').inputValue(), '2')
  assert.equal(await field('Spiellimit').inputValue(), '0')

  await field('Bei einer Spielerpause').selectOption('skip')
  const skip = await preview()
  assert.match(skip, /2 verschobene Spiele werden dauerhaft übersprungen/)
  assert.doesNotMatch(skip, /abgesagt/)
  await button('Zurück').tap()
  assert.equal(await field('Turniername').inputValue(), 'Neuer Name')
  assert.equal(await field('Bei einer Spielerpause').inputValue(), 'skip')

  // An expired clock cancels every open game before the pause policy applies.
  await field('Minuten').fill('1')
  const time = await preview()
  assert.match(time, /Zeitlimit beendet Runde 1 sofort/)
  assert.match(time, /4 offene Spiele werden abgesagt/)
  assert.doesNotMatch(time, /übersprungen/)
  await page.keyboard.press('Escape')
  assert.equal(await field('Minuten').inputValue(), '1')
  assert.deepEqual(await read(), before)

  // A reached game limit applies the skips first, then cancels the rest.
  await field('Minuten').fill('45')
  await field('Spiellimit').fill('1')
  const total = await preview()
  assert.match(total, /Spiellimit beendet Runde 1 sofort/)
  assert.match(total, /2 verschobene Spiele werden dauerhaft übersprungen/)
  assert.match(total, /2 offene Spiele werden abgesagt/)
  await button('Trotzdem speichern').tap()
  await dialog.waitFor({ state: 'hidden' })
  const [saved] = (await read()).tournaments
  assert.equal(saved.name, 'Neuer Name')
  const [round] = saved.rounds
  assert.equal(round.ended, 'limit')
  assert.deepEqual(round.matches[0], cup.rounds[0].matches[0])
  assert.deepEqual(round.matches.filter(m => m.skipped && !m.cancelled).map(m => m.id), ['wait1', 'wait2', 'old'])
  assert.deepEqual(round.matches.filter(m => m.cancelled).map(m => m.id), ['open1', 'open2'])

  await page.goto('/#turniere')
  await button('Neues Turnier').tap()
  await field('Turniername').fill('Training')
  await field('Anmeldung öffnen').check()
  await dialog.locator('summary').filter({ hasText: 'Spielplanung' }).tap()
  await mode('rolling')
  await field('Minuten').fill('')
  assert.ok(await button('Turnier erstellen').isDisabled())
  await mode('manual')
  await button('Turnier erstellen').tap()
  await dialog.waitFor({ state: 'hidden' })
  const [created] = (await read()).tournaments
  assert.equal(created.name, 'Training')
  assert.deepEqual(created.queue, queueDefaults)
})
