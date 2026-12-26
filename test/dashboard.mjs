// Run with `node test/dashboard.mjs`. No physical camera or persistent data needed.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

async function checkStandings(board, mode = 'rest') {
  await board.locator('.tv-table').evaluate(async (frame, mode) => {
    const nextFrame = () => new Promise(requestAnimationFrame)
    const rect = node => node.getBoundingClientRect()
    const head = frame.querySelector('thead')
    const body = frame.querySelector('tbody')
    const icons = row => [row.querySelector('.tv-rank'), row.querySelector('.tv-player .avatar')]
    const checkHeader = y => {
      for (const icon of icons(body.rows[0])) {
        const { left, width } = rect(icon)
        const hit = document.elementFromPoint(left + width / 2, y)
        if (!head.contains(hit)) throw new Error('Moving player covered a standings heading')
      }
    }
    if (mode === 'moving') {
      for (let i = 0; i < 10; i++) {
        checkHeader(rect(head).bottom - 2)
        await nextFrame()
      }
      return
    }
    // Let ResizeObserver update the page size and account for the pagination footer.
    await document.fonts.ready
    await nextFrame()
    await nextFrame()
    const area = rect(frame)
    const header = rect(head)
    let bottom = header.bottom
    if (!body.rows.length || !header.height) throw new Error('Missing standings rows or headings')
    for (const row of body.rows) {
      const box = rect(row)
      if (box.top < bottom - 1 || box.bottom > area.bottom + 1 || box.left < area.left - 1 || box.right > area.right + 1) {
        throw new Error('Standings row overlaps or overflows at ' + innerWidth + '×' + innerHeight)
      }
      for (const icon of icons(row)) {
        const face = rect(icon)
        if (!face.height || face.top < header.bottom + 2 || face.top < box.top || face.bottom > box.bottom) {
          throw new Error('Rank or avatar outside its row at ' + innerWidth + '×' + innerHeight)
        }
      }
      bottom = box.bottom
    }
    if (mode === 'crossing') {
      // Force both the rank badge and photo onto the heading line regardless of animation timing.
      const first = body.rows[0]
      const y = header.top + header.height / 2
      const offset = y - rect(first).top - rect(first).height / 2
      first.style.transform = 'translateY(' + offset + 'px)'
      try { checkHeader(y) } finally { first.style.removeProperty('transform') }
    }
  }, mode)
}

test('A guest dashboard follows the queue, standings, new results and public camera feed', async t => {
  const root = 'scratch/dashboard-matchup-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())

  const admin = (await browser.newContext({ baseURL: url })).request
  assert.ok((await admin.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const state = await (await admin.get('/api/state')).json()
  const cup = state.tournaments.find(tournament => tournament.id === 'demo-cup')
  const round = cup.rounds.at(-1)
  round.sequential = true
  const pending = [round.matches.at(-1), ...[0, 2, 4].map(i => ({
    id: 'next-' + i, a: [cup.players[i]], b: [cup.players[i + 1]], score: null,
  }))]
  round.matches.push({ ...pending[1], id: 'skip-me', skipped: true }, ...pending.slice(1))
  assert.ok((await admin.put('/api/state', { data: state })).ok())

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10000)
  await page.clock.install()
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await button('Dashboard').click()
  await page.waitForURL(url + '/#dashboard/demo-cup')
  const board = page.locator('.tv-board')
  const featured = board.locator('.tv-matchup')
  const overlay = board.locator('.tv-overlay')
  const queue = () => board.locator('.tv-queue [data-match]').evaluateAll(items => items.map(el => el.dataset.match))
  const rows = board.locator('.tv-standings tbody tr')
  const result = page.locator('.tv-result')
  await board.waitFor()
  await button('Vollbild').waitFor()
  assert.equal(await featured.getAttribute('data-match'), pending[0].id)
  assert.equal(await featured.locator('.avatar').count(), 3)
  assert.match(await featured.textContent(), /Jetzt am Tisch.*Spiel 3 · Einzel gegen Doppel/)
  assert.deepEqual(await queue(), pending.slice(1).map(m => m.id))
  assert.equal(await board.locator('.tv-change').count(), 0)
  assert.match(await board.locator('.tv-recent').textContent(), /Letztes Ergebnis.*2:5/)
  const before = await rows.allTextContents()
  assert.equal(before.length, cup.players.length)
  await checkStandings(board, 'crossing')
  assert.ok(await result.isHidden(), 'existing scores should not trigger a celebration')
  await button('Vollbild').click()
  await button('Vollbild beenden').waitFor()
  assert.ok(await board.evaluate(el => document.fullscreenElement === el))
  await button('Vollbild beenden').click()
  await button('Vollbild').waitFor()

  const camera = board.getByAltText(/Livebild vom Kickertisch/)
  assert.ok(await camera.isHidden())
  const path = '/api/camera/' + cup.id
  async function broadcast() {
    const { key } = await (await admin.put(path)).json()
    const headers = { 'x-camera-key': key, 'content-type': 'image/jpeg' }
    assert.ok((await admin.post(path, { headers, data: readFileSync('public/images/anna.jpg') })).ok())
    await camera.waitFor()
    await camera.evaluate(img => img.decode())
    await overlay.waitFor()
  }
  await broadcast()
  assert.equal(await overlay.getAttribute('data-match'), pending[0].id)
  assert.equal(await overlay.locator('.avatar').count(), 0)
  assert.ok(await board.locator('.tv-scorebar').isHidden())
  assert.ok((await admin.delete(path)).ok())
  await camera.waitFor({ state: 'hidden' })

  const data = { tournamentId: cup.id, match: pending[0], score: [5, 2] }
  assert.ok((await admin.patch('/api/score', { data })).ok())
  await result.waitFor()
  assert.match(await result.textContent(), /5\s*[:–-]?\s*2/)
  assert.ok(await board.locator('.tv-queue').evaluate(el => el.getAnimations({subtree:true}).length > 0))
  assert.ok(await board.locator('.tv-standings').evaluate(el => el.getAnimations({subtree:true}).length > 0))
  await checkStandings(board, 'moving')
  await board.locator('[data-match="next-4"]').waitFor()
  assert.equal(await featured.getAttribute('data-match'), pending[1].id)
  assert.deepEqual(await queue(), pending.slice(2).map(m => m.id))
  await board.locator('[data-player="demo-tim"] .tv-change.up').waitFor()
  await board.locator('[data-player="demo-david"] .tv-change.down').waitFor()
  assert.notDeepEqual(await rows.allTextContents(), before)
  await result.waitFor({ state: 'hidden', timeout: 15000 })
  await checkStandings(board)

  await page.emulateMedia({reducedMotion:'reduce'})
  await page.reload()
  await board.waitFor()
  assert.equal(await result.count(), 0)
  assert.equal(await board.locator('.tv-change').count(), 0)
  await broadcast()
  assert.ok((await admin.patch('/api/score', {data:{...data, match:pending[1], score:[1,5]}})).ok())
  await result.waitFor()
  assert.ok(await featured.isHidden())
  assert.deepEqual(await queue(), pending.slice(2).map(m => m.id))
  assert.equal(await board.evaluate(el => el.getAnimations({subtree:true}).length), 0)
  await result.getByRole('button', { name: 'Ergebnismeldung schließen' }).click()
  await result.waitFor({state:'hidden',timeout:1000})
  assert.equal(await overlay.getAttribute('data-match'), pending[2].id)
  assert.ok((await admin.delete(path)).ok())
  await camera.waitFor({ state: 'hidden' })
  assert.match(await board.locator('.tv-scorebar').textContent(), /Letztes Ergebnis/)
  for (const [width, height] of [[1920, 1080], [1280, 540], [844, 390], [800, 813], [900, 940], [320, 568], [360, 640], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await checkStandings(board)
    assert.ok(await featured.evaluate(el => {
      const box = el.getBoundingClientRect()
      return [...el.querySelectorAll('.tv-game-label,.avatar,.tv-side-name')].every(node => {
        const r = node.getBoundingClientRect()
        return r.height && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.right <= box.right + 1
      })
    }), 'Matchup overflow at ' + width + '×' + height)
  }
  assert.ok(await board.evaluate(el => el.scrollWidth <= el.clientWidth &&
    document.documentElement.scrollWidth <= document.documentElement.clientWidth))
  // The rolling window must take precedence over older, unplayed manual games.
  const updated = await (await admin.get('/api/state')).json()
  updated.tournaments[0].queue = {
    mode:'rolling', window:4, strategy:'balanced', format:'double', pause:'postpone',
    running:false, startedAt:null, minutes:0, limit:0,
  }
  const saved = await admin.put('/api/state',{data:updated})
  assert.ok(saved.ok())
  const version = (await saved.json()).version
  const start = await admin.post('/api/round',{data:{ tournamentId:cup.id,action:'start',version }})
  assert.ok(start.ok())
  const started = await start.json()
  const rolling = started.tournaments[0].rounds.at(-1).matches
  await board.locator('[data-match="'+rolling[0].id+'"]').waitFor()
  assert.equal(await featured.getAttribute('data-match'), rolling[0].id)
  assert.equal(await featured.locator('.avatar').count(), 4)
  assert.deepEqual(await queue(), rolling.slice(1).map(m => m.id))
  // Returning from a paginated phone view should free the pager's space for the last row.
  await page.setViewportSize({ width: 1440, height: 810 })
  await rows.nth(cup.players.length - 1).waitFor()
  await checkStandings(board)
  await page.setViewportSize({ width: 320, height: 568 })
  await checkStandings(board)
  assert.ok(await board.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth))
  await button('Seitenwechsel pausieren').click()
  const first = await rows.first().getAttribute('data-player')
  await button('Nächste Tabellenseite').click()
  assert.notEqual(await rows.first().getAttribute('data-player'), first)
  await checkStandings(board)
  // Paging by hand shortly before rotation gives the chosen page a full interval.
  await button('Seitenwechsel fortsetzen').click()
  await page.clock.fastForward(11000)
  await button('Vorherige Tabellenseite').click()
  await page.clock.fastForward(11000)
  assert.equal(await rows.first().getAttribute('data-player'), first)
  await page.clock.fastForward(1500)
  await board.locator('.tv-standings tbody tr:first-child:not([data-player="'+first+'"])').waitFor({ timeout: 1500 })
  const pause = await admin.post('/api/round',{data:{ tournamentId:cup.id,action:'pause',version:started.version }})
  assert.ok(pause.ok())
  await featured.getByText('Nächstes Spiel').waitFor()
  await board.getByText('Planung pausiert').waitFor()
  const end = await admin.post('/api/round',{data:{ tournamentId:cup.id,action:'end',version:(await pause.json()).version }})
  assert.ok(end.ok())
  await board.getByText('Keine offenen Spiele').waitFor()
  assert.equal(await featured.count(),0)
  assert.deepEqual(await queue(),[])
  const finished = await end.json()
  finished.tournaments[0].finished = true
  assert.ok((await admin.put('/api/state',{data:finished})).ok())
  await board.getByText('Abschlusstabelle').waitFor()
  assert.equal(await featured.count(),0)
  await button('Dashboard schließen').click()
  await board.waitFor({ state: 'hidden' })
  await button('Turnierdetails').click()
  await button('Dashboard').waitFor()
})
