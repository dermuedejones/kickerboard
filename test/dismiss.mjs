// Run with `node test/dismiss.mjs`. All games and sessions stay in memory.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('Dismissing a toast or turn call leaves games untouched and the next call actionable', async t => {
  const root = 'scratch/dismiss-dist'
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
  await admin.goto('/#admin/' + adminKey)
  await admin.locator('.toast button.dismiss-button').click({ timeout: 3000 })
  await admin.locator('.toast').waitFor({ state: 'hidden', timeout: 1000 })

  const phone = await browser.newPage({ baseURL, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } })
  phone.setDefaultTimeout(10000)
  const tournamentId = 'demo-cup'
  const data = { tournamentId, name: 'Greta Test', nickname: '', image: '' }
  assert.ok((await phone.request.post('/api/player/register', { data })).ok())
  const { playerId } = (await (await phone.request.get('/api/session')).json()).session
  const read = async () => (await admin.request.get('/api/state')).json()
  const save = async state => assert.ok((await admin.request.put('/api/state', { data: state })).ok())
  const state = await read()
  const cup = state.tournaments[0]
  const matches = cup.players.filter(id => id !== playerId).slice(0, 3).map((id, i) => ({
    id: 'dismiss-' + i, a: [playerId], b: [id], score: null,
  }))
  cup.rounds = [{ id: 'turns', date: cup.date, sequential: true, matches }]
  await save(state)
  await phone.goto('/')
  const call = phone.locator('.turn-call')
  const open = call.locator('button.turn-open')
  const touch = await phone.context().newCDPSession(phone)
  async function swipe(dx, dy) {
    const box = await open.boundingBox()
    const point = step => ({ x: box.x + box.width * .7 + dx * step, y: box.y + box.height / 2 + dy * step })
    const send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints })
    await send('touchStart', [point(0)])
    for (let n = 1; n <= 6; n++) await send('touchMove', [point(n / 6)])
    await send('touchEnd', [])
  }
  for (const i of [0, 1]) {
    await open.waitFor()
    if (i === 0) await call.locator('button.dismiss-button').tap()
    else {
      // Short and vertical drags should neither dismiss the call nor open the editor.
      const { x, y, width, height } = await open.boundingBox()
      await phone.mouse.move(x + width * .15, y + height / 2)
      await phone.mouse.down()
      await phone.mouse.move(x + width * .15 + 24, y + height / 2, { steps: 5 })
      await phone.mouse.up()
      assert.equal(await phone.getByRole('dialog').count(), 0)
      await swipe(6, -52)
      assert.ok(await call.isVisible())
      assert.equal(await phone.getByRole('dialog').count(), 0)
      await open.scrollIntoViewIfNeeded()
      await swipe(-124, 3)
    }
    await call.waitFor({ state: 'hidden' })
    assert.equal(await phone.getByRole('dialog').count(), 0)

    // Observe an actual poll and rerender before reloading the same tab.
    const updated = await read()
    const name = 'Testturnier ' + i
    updated.tournaments[0].name = name
    await save(updated)
    await phone.locator('.cup-head h1').filter({ hasText: name }).waitFor()
    assert.equal(await call.isVisible(), false)
    await phone.reload()
    await phone.getByRole('button', { name: 'Spiel ' + (i + 1) + ' – Ergebnis eintragen' }).waitFor()
    assert.equal(await call.isVisible(), false)
    assert.deepEqual((await read()).tournaments[0].rounds[0].matches.map(m => m.score),
      matches.map((_, j) => j < i ? [5, 2] : null))
    const result = await admin.request.patch('/api/score', { data: { tournamentId, match: matches[i], score: [5, 2] } })
    assert.ok(result.ok())
  }
  await open.tap()
  const editor = phone.getByRole('dialog', { name: 'Ergebnis eintragen' })
  const opponent = state.players.find(p => p.id === matches[2].b[0]).name
  assert.equal(await editor.getByTitle(opponent, { exact: true }).textContent(), opponent.split(' ')[0])
  await editor.getByText('Greta (du)', { exact: true }).waitFor()
})
