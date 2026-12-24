import { test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { today } from '../src/seed.ts'

const button = (page,name)=>page.getByRole('button',{name,exact:true})
test('new results animate the correct Elo on the phone, live TV and all-time ranking',async t=>{
  const root='scratch/elo-motion-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',root,demo:false,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const phone=await browser.newPage({baseURL,viewport:{width:320,height:640},isMobile:true,hasTouch:true})
  const tv=await browser.newPage({baseURL,viewport:{width:1440,height:900}})
  const list=await browser.newPage({baseURL,reducedMotion:'reduce'})
  const errors=[]
  for (const page of [phone,tv,list]) {
    page.setDefaultTimeout(11000)
    page.on('pageerror',e=>errors.push(e.message))
  }
  const api=phone.request
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const read=async()=>await (await api.get('/api/state')).json()
  const state=await read()
  state.players=['Mia','Ben','Ali','Lea'].map(name=>({id:name,name,image:''}))
  const players=state.players.map(p=>p.id)
  const date=today()
  state.tournaments=['elo','points'].map(mode=>({
    id:mode,name:'Cup '+mode,date,kind:'day',players,finished:false,scoring:{mode,elo:{...state.settings,k:64}},
    rounds:[{id:'round-'+mode,date,matches:[{id:'match-'+mode,a:['Mia','Ben'],b:['Ali','Lea'],score:null}]}],
  }))
  const initial=await api.put('/api/state',{data:state})
  assert.ok(initial.ok(),await initial.text())
  await phone.goto('/#turnier/elo')
  await tv.goto('/#dashboard/elo')
  await list.goto('/#ranglisten')
  await tv.locator('.tv-table tbody tr').first().waitFor()
  await list.getByText('Keine Ergebnisse',{exact:true}).waitFor()
  assert.equal(await tv.locator('.elo-shift').count(),0)
  async function enter() {
    await button(phone,'Spiel 1 – Ergebnis eintragen').tap()
    await button(phone,'5:1').tap()
    await button(phone,'5:1 speichern').tap()
  }
  await enter()
  const toast=phone.locator('.elo-toast')
  await toast.waitFor()
  assert.match(await toast.textContent(),/Turnier-Elo/)
  assert.equal(await toast.locator('.elo-person').count(),4)
  assert.ok(await toast.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().bottom<=innerHeight))
  assert.deepEqual(await toast.locator('.elo-badge').allTextContents(),['+32','+32','-32','-32'])
  assert.ok(await toast.locator('.elo-badge').first().evaluate(el=>getComputedStyle(el).animationName==='elo-rise'))
  await button(phone,'Benachrichtigung schließen').tap()
  await toast.waitFor({state:'hidden'})
  await tv.locator('.tv-result .elo-badge').first().waitFor()
  assert.equal(await tv.locator('.tv-result .elo-badge').count(),4)
  const tvLeader=tv.locator('tr[data-player="Mia"] .elo-shift')
  assert.equal(await tvLeader.getAttribute('data-delta'),'+32')
  assert.equal(await tvLeader.textContent(),'1032')
  await list.locator('.elo-shift[data-delta="+16"]').first().waitFor()
  assert.equal(await list.locator('.elo-counter[data-count]').count(),0)
  await button(list,'Statistik von Mia').click()
  const stats=list.getByRole('dialog',{name:'Spielerstatistik'})
  assert.equal(await stats.locator('.ps-elo b').textContent(),'1016')
  // An edit to the scorer does not cause a second celebration.
  const match=(await read()).tournaments[0].rounds[0].matches[0]
  assert.ok((await api.patch('/api/score',{data:{tournamentId:'elo',match,score:[2,5]}})).ok())
  await stats.getByText('984',{exact:true}).waitFor()
  await tv.waitForFunction(()=>document.querySelector('tr[data-player="Mia"] td:last-child')?.textContent==='968')
  await tvLeader.waitFor({state:'hidden'})
  await phone.goto('/#turnier/points')
  await button(phone,'Spiel 1 – Ergebnis eintragen').waitFor()
  assert.equal(await toast.count(),0)
  await enter()
  await toast.waitFor()
  assert.match(await toast.textContent(),/Gesamt-Elo/)
  assert.equal(await phone.locator('.rankings .elo-shift').count(),0)
  assert.equal(await phone.locator('.rankings tbody tr:first-child td:last-child').textContent(),'3')
  await phone.reload()
  await button(phone,'Spiel 1 – Ergebnis bearbeiten').waitFor()
  assert.equal(await toast.count(),0)
  assert.deepEqual(errors,[])
})
