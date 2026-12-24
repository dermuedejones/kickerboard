import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page, name) => page.getByRole('button', { name, exact:true })
const enter = (page, n) => button(page, 'Spiel ' + n + ' – Ergebnis eintragen')
const edit = (page, n) => button(page, 'Spiel ' + n + ' – Ergebnis bearbeiten')

async function submit(page, score) {
  const dialog = page.getByRole('dialog')
  await button(dialog, score ?? 'Ergebnis entfernen').click()
  await button(dialog, score ? score + ' speichern' : 'Entfernen').click()
  await dialog.waitFor({ state:'hidden' })
}

async function checkAdmin(page, n, score) {
  await button(page, 'Turnieroptionen').waitFor()
  if (!score) return enter(page, n).waitFor()
  await edit(page, n).waitFor()
  await page.locator('.match-card').filter({ has:edit(page, n) }).locator('.score').filter({ hasText:score }).waitFor()
}

async function exercise(context, n) {
  const tabs = await Promise.all([context.newPage(), context.newPage()])
  await Promise.all(tabs.map(page => page.goto('/#turnier/cup')))
  let previous = null
  for (const [i, score] of ['5:0','2:5','5:3',null,'4:5'].entries()) {
    const page = tabs[i % 2]
    const other = tabs[1 - i % 2]
    await page.bringToFront()
    await (previous ? edit(page, n) : enter(page, n)).click()
    await submit(page, score)
    await checkAdmin(page, n, score)
    // Let the other tab pick up the change through normal session and score polling.
    await other.bringToFront()
    await checkAdmin(other, n, score)
    previous = score
  }
  await Promise.all(tabs.map(async page => {
    await page.reload()
    await checkAdmin(page, n, previous)
  }))
  return tabs
}

test('Owner and delegated player can correct scores from either tab and retain their roles', async t => {
  const root = 'scratch/admin-scoring-dist'
  await build({ build:{ outDir:root }, logLevel:'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database:':memory:', root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const owner = await browser.newContext({ baseURL })
  const player = await browser.newContext({ baseURL })
  for (const context of [owner, player]) context.setDefaultTimeout(12000)
  assert.ok((await owner.request.post('/api/auth/admin', { data:{ key:adminKey } })).ok())
  const data = await (await owner.request.get('/api/state')).json()
  const date = '2026-03-16'
  data.players = ['Anna','Berta','Chris','Dani'].map((name,i) => ({ id:'p'+i, name, image:'' }))
  data.tournaments = [{
    id:'cup', date, name:'Test-Cup', kind:'day', finished:false, players:data.players.map(p => p.id),
    rounds:[{ id:'round', date, sequential:true, matches:[
      { id:'one', a:['p0'], b:['p1'], score:null },
      { id:'two', a:['p2'], b:['p3'], score:null },
      { id:'three', a:['p0'], b:['p2'], score:null },
    ] }],
  }]
  assert.ok((await owner.request.put('/api/state', { data })).ok())
  await exercise(owner, 1)

  for (const [link, redeem] of [['link','redeem'], ['admin-link','redeem-admin']]) {
    const response = await owner.request.post('/api/auth/' + link, { data:{ playerId:'p2' } })
    assert.ok(response.ok())
    assert.ok((await player.request.post('/api/auth/' + redeem, { data:await response.json() })).ok())
  }
  const [first, second] = await exercise(player, 2)
  const notice = first.getByRole('status').filter({ hasText:'Admin-Modus' })
  await second.bringToFront()
  await button(second, 'Admin-Modus ausschalten').click()
  await button(second, 'Admin-Modus einschalten').waitFor()
  await first.bringToFront()
  await notice.waitFor()
  await button(first, 'Admin-Modus einschalten').waitFor()
  assert.ok(await button(first, 'Turnieroptionen').isHidden())
  assert.ok(await edit(first, 2).isHidden())

  // A participant can still enter their next result once, but cannot correct it.
  await enter(first, 3).click()
  await submit(first, '5:1')
  await first.locator('.played-match .score').filter({ hasText:'5:1' }).waitFor()
  assert.ok(await edit(first, 3).isHidden())
  await second.bringToFront()
  await button(second, 'Admin-Modus einschalten').click()
  await button(second, 'Admin-Modus ausschalten').waitFor()
  await first.bringToFront()
  await checkAdmin(first, 2, '4:5')
  await checkAdmin(first, 3, '5:1')
  assert.ok(await notice.isHidden())
  const { session } = await (await player.request.get('/api/session')).json()
  assert.equal(session.playerId, 'p2')
  assert.equal(session.admin, true)
})
