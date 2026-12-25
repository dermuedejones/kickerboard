// Run with node test/retainedDraft.mjs. Two devices share an in-memory demo.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('A score in another tournament keeps the first and subsequent manual draws open for explicit retry', async t => {
  const root = 'scratch/retained-draft-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const page = await browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(8000)
  const scorer = await browser.newContext({ baseURL })
  for (const device of [page, scorer]) {
    assert.ok((await device.request.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  }
  const read = async () => (await scorer.request.get('/api/state')).json()
  const demo = state => state.tournaments.find(cup => cup.id === 'demo-cup')
  const draft = state => state.tournaments.find(cup => cup.name === 'Hallenpokal')
  const dialog = page.getByRole('dialog')
  const button = name => page.getByRole('button', { name, exact: true })
  const field = name => dialog.getByLabel(name, { exact: true })
  const count = dialog.getByRole('spinbutton', { name: /Spiele pro Runde/ })
  const seats = () => dialog.locator('.pair select').evaluateAll(fields => fields.map(f => f.value))
  const isSave = r => r.url().endsWith('/api/state') && r.request().method() === 'PUT'
  const writes = []
  page.on('response', r => { if (isSave(r)) writes.push(r.status()) })
  async function submit(label, status) {
    const pending = page.waitForResponse(isSave)
    await button(label).tap()
    const response = await pending
    assert.equal(response.status(), status)
    return response.request().postDataJSON()
  }

  await page.goto('/#turniere')
  await button('Neues Turnier').tap()
  await field('Turniername').fill('Hallenpokal')
  for (const name of ['Anna Fischer', 'Jonas Weber']) await dialog.getByText(name, { exact: true }).tap()
  await field('Spielername').fill('Ali König')
  await button('Name hinzufügen').tap()
  await button('Zur Auslosung').tap()

  for (const [label, n, score] of [['Turnier starten', 6, [5, 2]], ['Runde starten', 4, [1, 5]]]) {
    if (label === 'Runde starten') await button('Neue Runde').tap()
    await count.fill(String(n))
    await field('Spielform').selectOption('single')
    const opponent = await field('Spiel 1, Seite b, Spieler 1').inputValue()
    await field('Spiel 1, Seite a, Spieler 1').selectOption(opponent)
    const preview = await seats()

    // The remote change comes after the draw, so the first PUT must be stale.
    const other = demo(await read())
    const match = other.rounds.at(-1).matches.at(-1)
    const result = await scorer.request.patch('/api/score', { data: { tournamentId: other.id, match, score } })
    assert.equal(result.status(), 200)
    const latest = await result.json()
    const stale = await submit(label, 409)
    await dialog.getByRole('alert').filter({ hasText: 'Dein Entwurf ist erhalten.' }).waitFor()
    assert.equal(await count.inputValue(), String(n))
    assert.equal(await field('Spielform').inputValue(), 'single')
    assert.deepEqual(await seats(), preview)
    assert.deepEqual(await read(), latest, 'A conflict must not trigger an automatic retry')

    const retry = await submit(label, 200)
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(retry.version, latest.version)
    const stored = await read()
    assert.deepEqual(demo(stored), demo(latest))
    assert.deepEqual(demo(stored).rounds.at(-1).matches.at(-1).score, score)
    const cup = draft(stored)
    assert.equal(cup.id, draft(stale).id)
    assert.deepEqual(cup.players, draft(stale).players)
    assert.deepEqual(cup.players.map(id => stored.players.find(p => p.id === id).name), ['Anna Fischer', 'Jonas Weber', 'Ali König'])
    assert.equal(stored.players.filter(p => p.name === 'Ali König').length, 1)
    assert.equal(cup.rounds.length, label === 'Turnier starten' ? 1 : 2)
    assert.equal(cup.rounds.at(-1).matches.length, n)
    assert.deepEqual(cup.rounds.at(-1).matches, draft(stale).rounds.at(-1).matches)
  }
  assert.deepEqual(writes, [409, 200, 409, 200])
})
