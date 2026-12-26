import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { nextFixtures } from '../src/classic.ts'
import { defaults, today } from '../src/seed.ts'

function tournament(id, mode, stages = 0) {
  const date = today()
  const cup = {
    id, name: id, date, kind: 'day', finished: false, registration: false, players: ['a','b','c'], rounds: [],
    scoring: { mode, elo: { ...defaults, k: 64 } },
  }
  if (stages) {
    cup.classic = { format: 'single', groupCount: 1, qualifiers: 2, groups: [[['a'],['b'],['c']]] }
    for (let i = 0; i < stages; i++) {
      const matches = nextFixtures(cup).map(({a,b}, j) => ({
        id: id + '-' + i + '-' + j, a, b, score: a[0] < b[0] ? [5,2] : [2,5],
      }))
      cup.rounds.push({ id: id + '-' + i, date, sequential: i === 0, matches })
    }
  } else {
    const matches = [
      { id: id + '-1', a: ['a'], b: ['b'], score: [5,1] },
      { id: id + '-2', a: ['a'], b: ['c'], score: [5,2] },
      { id: id + '-3', a: ['a'], b: ['b'], score: [4,5] },
    ]
    cup.rounds.push({ id: id + '-round', date, sequential: true, matches: mode === 'elo' ? matches.slice(0,1) : matches })
  }
  return cup
}

test('Tournament standings follow the local method except for classic group points', async t => {
  const root = 'scratch/standings-board-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const admin = (await browser.newContext({ baseURL })).request
  assert.ok((await admin.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const state = await (await admin.get('/api/state')).json()
  state.players = ['a','b','c'].map(id => ({ id, name: 'Spieler mit langem Namen ' + id, image: '' }))
  const methods = [
    ['elo', 'Elo', '1032'],
    ['points', 'Pkt.', '6'],
    ['goalDifference', 'Diff.', '+6'],
    ['winRate', 'Quote', '66,7 %'],
    ['encounters', 'Pkt.', '133,2'],
  ]
  state.tournaments = methods.map(([mode]) => tournament(mode, mode))
  state.tournaments.push(tournament('groups', 'winRate', 1), tournament('playoffs', 'points', 2))
  const saved = await admin.put('/api/state', { data: state })
  assert.ok(saved.ok(), await saved.text())

  const page = await browser.newPage({ baseURL, reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  const board = page.locator('.tv-standings')
  for (const [id, label, value, title] of [
    ...methods, ['groups', 'Pkt.', '6', 'Gruppe A'], ['playoffs', 'Pkt.', '9', 'Klassische Punkte'],
  ]) {
    await page.goto('/#dashboard/' + id)
    await page.getByRole('heading', { name: id, exact: true }).waitFor()
    if (title) assert.equal(await board.locator('h2').textContent(), title)
    assert.equal(await board.locator('th:last-child').textContent(), label)
    assert.equal(await board.locator('tr[data-player="a"] td:last-child').textContent(), value)
    for (const [width, height] of [[320,568], [591,360], [844,390], [900,1280], [1440,900]]) {
      await page.setViewportSize({ width, height })
      const clipped = await board.evaluate(async panel => {
        await document.fonts.ready
        await new Promise(requestAnimationFrame)
        const cells = panel.querySelectorAll('th:last-child, td:last-child, .tv-section-head')
        return [...cells].filter(cell => !cell.clientWidth || cell.scrollWidth > cell.clientWidth + 1
          || cell.scrollHeight > cell.clientHeight + 1).map(cell => cell.textContent)
      })
      assert.deepEqual(clipped, [], id + ' at ' + width + '×' + height)
    }
  }

  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/#turnier/groups')
  const link = page.getByRole('link', { name: 'Rangliste · Siegquote' })
  assert.equal(await link.getAttribute('href'), '#ranglisten/groups')
  assert.ok(await link.evaluate(node => node.getBoundingClientRect().right <= innerWidth))
  for (const [id, label, value] of methods) {
    await page.goto('/#ranglisten/' + id)
    await page.waitForFunction(id => document.querySelector('select[aria-label="Turnier filtern"]')?.value === id, id)
    const table = page.locator('.rankings.detailed')
    const headers = await table.locator('th').allTextContents()
    assert.equal(headers.at(-1), label)
    assert.equal(headers.filter(text => text === 'Diff.').length, 1)
    assert.equal(headers.filter(text => ['Siege %','Quote'].includes(text)).length, 1)
    const first = table.locator('tbody tr:first-child td:last-child')
    assert.equal(await first.textContent(), value)
    assert.ok(await first.isVisible())
    assert.ok(await table.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1), id)
  }
})
