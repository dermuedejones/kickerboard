import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const field = (page,name) => page.getByLabel(name,{exact:true})
const tab = (page,name) => page.getByRole('tab',{name,exact:true})
const match = (id,a,b,score) => ({id, a:[...a], b:[...b], score})
const players = ['a','b','c','d']
const cup = (id,name,date,matches,finished=false) => ({
  id,name,date,players,finished,kind:'day',rounds:[{id:id+'-round',sequential:true,date,matches}],
})

test('encounter standings, filters and open games stay in sync after a correction and deletion',async t=>{
  const root = 'scratch/encounter-views-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:false,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const admin = await browser.newPage({baseURL,viewport:{width:1280,height:840}})
  const mobile = await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:320,height:680}})
  const errors = []
  for (const page of [admin,mobile]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror',err=>errors.push(err.message))
  }
  const api = admin.request
  const read = async () => (await api.get('/api/state')).json()
  const update = async state => {
    const saved = await api.put('/api/state',{data:state})
    assert.ok(saved.ok(),await saved.text())
  }
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const state = await read()
  state.players = ['Anna Weber','Ben Müller','Carla Schulz','David Klein'].map((name,i)=>({name,id:players[i],image:''}))
  state.players[0].nickname = 'Anni'
  state.tournaments = [
    cup('new','Wintercup','2025-01-11',[match('third','a','b',[4,5]),match('open','b','a',null)]),
    cup('old','Sommercup','2024-06-07',[match('first','a','b',[5,3]),match('second','b','a',[2,5]),
      match('pair','ab','cd',[5,2]),match('return','dc','ba',[5,2])],true),
  ]
  await update(state)
  const dialog = admin.getByRole('dialog')
  const save = async () => {
    await button(dialog,'Speichern').click()
    await dialog.waitFor({state:'hidden'})
  }
  await admin.goto('/#ranglisten')
  await mobile.goto('/#turnier/new')
  const hint = text => mobile.locator('.encounter-hint').filter({hasText:text}).first().waitFor()
  await hint('Bilanz 3:5')
  await tab(admin,'Begegnungen').click()
  const rows = admin.locator('.encounter-row')
  assert.equal(await rows.count(),2)
  await rows.filter({hasText:'Tore 7:7'}).locator('summary').click()
  await rows.getByText(/alphabetisch/).waitFor()
  await field(admin,'Spieler suchen').fill('Weber Müller')
  assert.equal(await rows.count(),2)
  await button(admin,'Einzel').click()
  assert.equal(await rows.count(),1)
  await rows.locator('summary').click()
  assert.equal(await rows.locator('.pair-score span').textContent(),'5:3')
  assert.equal(await rows.locator('.pair-score small').textContent(),'Tore 14:10')
  assert.deepEqual(await rows.locator('.pair-results b').allTextContents(),['4:5','5:3','5:2'])
  await field(admin,'Jahr').selectOption('2024')
  assert.equal(await rows.locator('.pair-score small').textContent(),'Tore 10:5')
  await field(admin,'Jahresverlauf').selectOption('5')
  await admin.getByText('Keine Begegnungen',{exact:true}).waitFor()
  await field(admin,'Jahr').selectOption('')
  await tab(admin,'Tabelle').click()
  await button(admin,'Gesamtwertung').click()
  await button(dialog,'Begegnungspunkte').click()
  assert.equal(await field(dialog,'Durchläufe').inputValue(),'1000')
  await field(dialog,'Doppel 5:4').fill('5')
  await save()
  const leader = admin.locator('.rankings tbody tr:first-child')
  assert.equal(await leader.locator('td:last-child').textContent(),'114,4')
  assert.equal(await leader.locator('td:nth-child(3)').textContent(),'1')
  await button(leader,'Statistik von Anni').click()
  assert.deepEqual(await dialog.locator('.ps-totals dd').allTextContents(),['3','2','1','14:10'])
  await button(dialog,'Schließen').click()
  await button(admin,'Doppel').click()
  assert.equal(await leader.locator('td:last-child').textContent(),'115,5')
  await button(admin,'Gesamt').click()
  await field(admin,'Turnier filtern').selectOption('new')
  await admin.locator('.rankings th[title="Elo"]').waitFor()
  await button(admin,'Turnierwertung').click()
  await button(dialog,'Begegnungspunkte').click()
  await field(dialog,'Punkte je Begegnung').fill('20')
  await save()
  assert.equal(await leader.locator('td:last-child').textContent(),'122,4')
  assert.equal((await read()).settings.encounters.bonus,10)
  await mobile.locator('.live th[title="Begegnungen"]').waitFor({state:'attached'})
  await mobile.goto('/#ranglisten')
  await tab(mobile,'Begegnungen').click()
  await mobile.locator('.encounter-row').first().locator('summary').click()
  assert.ok(await mobile.locator('.ranking-panel').evaluate(el=>el.scrollWidth<=el.clientWidth))
  assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await mobile.goto('/#turnier/new')
  await field(admin,'Turnier filtern').selectOption('')
  await tab(admin,'Begegnungen').click()
  const change = async score=>{
    const current = (await read()).tournaments.find(t=>t.id==='new')
    const result = await api.patch('/api/score',{data:{tournamentId:current.id,match:current.rounds[0].matches[0],score}})
    assert.ok(result.ok(),await result.text())
  }
  await change([5,0])
  await hint('Bilanz 1:5')
  await rows.getByText('Tore 15:5',{exact:true}).waitFor()
  await change(null)
  await hint('Bilanz 2:5')
  await rows.getByText('Tore 10:5',{exact:true}).waitFor()
  const remaining = await read()
  remaining.tournaments = remaining.tournaments.filter(t=>t.id==='new')
  await update(remaining)
  await hint('Erstduell')
  await admin.getByText('Keine Begegnungen',{exact:true}).waitFor()
  assert.deepEqual(errors,[])
})
