import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { queueDefaults } from '../src/schedule.ts'

test('A phone admin can correct, clear and restore results across rounds and a tournament closure', async t => {
  const root = 'scratch/score-corrections-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const phone = await browser.newPage({ baseURL, isMobile:true, hasTouch:true, viewport:{ width:320, height:568 } })
  const viewer = await browser.newPage({ baseURL })
  for (const page of [phone, viewer]) page.setDefaultTimeout(12000)
  const dialog = phone.getByRole('dialog')
  const button = (scope,name) => scope.getByRole('button',{name,exact:true})
  const tap = name => button(phone,name).tap()
  const read = async () => (await phone.request.get('/api/state')).json()
  assert.ok((await phone.request.post('/api/auth/admin',{data:{ key:adminKey }})).ok())
  const data = await read()
  const date = '2026-03-16'
  data.players = ['Anna','Berta','Chris','Dani'].map((name,i)=>({ id:'p'+i, name, image:'' }))
  const cup = {
    id:'cup', date, name:'Testliga', kind:'league', finished:false,
    players:data.players.map(p=>p.id), paused:['p0'],
    queue:{...queueDefaults, mode:'rolling', pause:'skip', running:true, startedAt:Date.now(), roundId:'live', window:1},
    rounds:[
      {id:'old',date,ended:'admin',sequential:true,rolling:true,matches:[
        {id:'old-game', a:['p0'], b:['p1'], score:[5,0], playedAt:12345},
        {id:'legacy', a:['p2'], b:['p3'], score:null, skipped:true, cancelled:true},
      ]},
      {id:'live',date,sequential:true,rolling:true,matches:[
        {id:'played', a:['p0','p2'], b:['p3'], score:[2,5]},
        {id:'next', a:['p1'], b:['p2'], score:null},
      ]},
    ],
  }
  data.tournaments = [cup]
  assert.ok((await phone.request.put('/api/state',{data})).ok())
  const stored = async () => (await read()).tournaments[0]
  const row = (page,n) => page.locator('.games-table tbody tr').filter({has:page.getByText('#'+n,{exact:true})})
  const edit = n => row(phone,n).locator('.result-button').tap()
  const save = async value => {
    await button(dialog,value).tap()
    await button(dialog,value+' speichern').tap()
    await dialog.waitFor({state:'hidden'})
  }
  const clear = async () => {
    await button(dialog,'Ergebnis entfernen').tap()
    await button(dialog,'Entfernen').tap()
    await dialog.waitFor({state:'hidden'})
  }
  await phone.goto('/#turnier/cup')
  await viewer.goto('/#turnier/cup')
  await tap('Letztes Ergebnis bearbeiten')
  await dialog.getByText(/Runde 2 · Spiel 1 \(#3\)/).waitFor()
  await save('5:1')
  assert.deepEqual((await stored()).rounds[1].matches[0].score,[5,1])
  assert.ok(await button(viewer,'Letztes Ergebnis bearbeiten').isHidden())
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  await button(viewer,'Alle Spiele').click()
  await tap('Alle Spiele')
  const filter = phone.getByLabel('Spielstatus',{exact:true})
  await filter.selectOption('played')
  await edit(1)
  await save('1:5')
  await row(viewer,1).getByText('1 : 5',{exact:true}).waitFor()
  await edit(1)
  await clear()
  await row(phone,1).waitFor({state:'hidden'})
  await tap('Erneut eintragen')
  await save('5:2')
  assert.deepEqual((await stored()).rounds[0].matches[0],{...cup.rounds[0].matches[0],score:[5,2]})
  await edit(3)
  await dialog.getByText(/Runde 2 · Spiel 1 \(#3\)/).waitFor()
  await clear()
  await row(viewer,3).getByText('Ergebnis entfernt',{exact:true}).waitFor()
  assert.equal(await row(viewer,3).locator('.result-button,.late-score').count(),0)
  await phone.reload()
  await tap('Alle Spiele')
  await filter.selectOption('removed')
  await edit(3)
  await save('5:4')
  await filter.selectOption('cancelled')
  await button(row(phone,2),'Nachtragen').tap()
  await dialog.getByText(/wurde abgesagt/).waitFor()
  await save('5:3')
  const after = await stored()
  assert.deepEqual(after.rounds[0].matches[1], {id:'legacy', a:['p2'], b:['p3'], score:[5,3]})
  assert.deepEqual(after.rounds[1].matches,[{...cup.rounds[1].matches[0],score:[5,4]},cup.rounds[1].matches[1]])
  assert.deepEqual(after.queue,cup.queue)
  await tap('Turnieroptionen')
  await tap('Turnier beenden')
  await tap('Beenden')
  await tap('Spielplan')
  await tap('Spiel 1 – Ergebnis bearbeiten')
  await clear()
  await phone.reload()
  await tap('Spiel 1 – Ergebnis eintragen')
  await save('0:5')
  const finished = await stored()
  assert.equal(finished.finished,true)
  assert.deepEqual(finished.rounds[1].matches[0].score,[0,5])
  assert.equal(finished.rounds[1].matches[1].cancelled,true)
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
})
