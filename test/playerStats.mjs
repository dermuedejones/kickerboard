import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('Player statistics are public, responsive and update while the dialog is open', async t => {
  const root = 'scratch/player-stats-dist'
  await build({ build:{ outDir:root }, logLevel:'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:', root, adminKey, demo:true})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(() => browser.close())
  const admin = (await browser.newContext({baseURL})).request
  assert.ok((await admin.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const phone = await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:320,height:590}})
  phone.setDefaultTimeout(12000)
  const button = (scope,name) => scope.getByRole('button',{name,exact:true})
  const stats = phone.getByRole('dialog',{name:'Spielerstatistik'})
  const select = stats.getByLabel('Turnier für Statistik')
  const card = phone.locator('.player-card').filter({hasText:'Jonas Weber'})
  const fits = async () => assert.ok(await stats.evaluate(el =>
    el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth))
  await phone.goto('/#spieler')
  await button(card,'Statistik').tap()
  await stats.getByText('4 Siege in Folge').waitFor()
  assert.equal(await select.inputValue(),'demo-cup')
  assert.deepEqual(await stats.locator('dd').allTextContents(),['4','4','0','20:10'])
  assert.deepEqual(await stats.locator('.ps-form strong').allTextContents(),['5:1','5:4','5:2','5:3'])
  await fits()
  await select.selectOption('')
  await stats.getByText(/noch keine Ergebnisse/).waitFor()

  const data = await (await admin.get('/api/state')).json()
  const [a,b,c] = data.tournaments[0].players
  const date = '2026-03-01'
  data.players.find(p => p.id===a).nickname = 'Zielwasser'
  data.players.push({id:'extra',name:'Paula Pausenlos',image:''})
  data.tournaments.unshift({
    id:'real',date,name:'Sommerliga',kind:'league',finished:false,players:[a,b,c],
    scoring:{mode:'elo',elo:{...data.settings,k:80}},
    rounds:[{id:'one',date,matches:[{id:'game',a:[b],b:[a,c],score:[5,3]}]}],
  })
  assert.ok((await admin.put('/api/state',{data})).ok())
  await stats.getByText('Zielwasser').waitFor()
  assert.equal(await stats.locator('.ps-elo b').textContent(),'984')
  await select.selectOption('real')
  await stats.getByText('960',{exact:true}).waitFor()
  assert.deepEqual(await stats.locator('dd').allTextContents(),['1','0','1','3:5'])
  await stats.getByText('Mit Max Berger').waitFor()
  await fits()
  await phone.setViewportSize({width:1100,height:800})
  await fits()
  const saved = await (await admin.get('/api/state')).json()
  const removal = await admin.post('/api/tournament/delete',{data:{version:saved.version,tournamentId:'real'}})
  assert.ok(removal.ok())
  await stats.getByText(/noch keine Ergebnisse/).waitFor()
  assert.equal(await select.inputValue(),'')
  await button(stats,'Schließen').tap()
  await card.locator('.player-tile').tap()
  await phone.getByRole('dialog').waitFor()
  assert.ok(await stats.isHidden())
  await phone.keyboard.press('Escape')

  // Viewing someone else's statistics must not require permission to edit them.
  const link = await admin.post('/api/auth/link',{data:{playerId:b}})
  assert.ok((await phone.request.post('/api/auth/redeem',{data:await link.json()})).ok())
  await phone.setViewportSize({width:320,height:590})
  await phone.reload()
  await button(phone,'Mein Profil').waitFor()
  const other = phone.locator('.player-card').filter({hasText:'Paula Pausenlos'})
  assert.ok(await other.locator('.player-tile').isDisabled())
  await button(other,'Statistik').tap()
  await stats.getByText('Paula Pausenlos').waitFor()
  const next = await (await admin.get('/api/state')).json()
  next.players = next.players.filter(p => p.id !== 'extra')
  assert.ok((await admin.put('/api/state',{data:next})).ok())
  await stats.getByText('Profil entfernt').waitFor()
  await button(stats,'Schließen').tap()
  await button(phone,'Mein Profil').tap()
  await button(phone,'Meine Statistik').tap()
  await stats.getByText('Lena Hoffmann', {exact:true}).waitFor()
  await fits()
})
