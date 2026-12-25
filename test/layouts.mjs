import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('Optional layouts keep real queue positions, score permissions, player calls and live results', async t=>{
  const root='scratch/layout-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,adminKey,root})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||'/usr/bin/chromium'})
  t.after(()=>browser.close())
  const desktop=await browser.newPage({baseURL,viewport:{width:1366,height:900}})
  const phone=await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:390,height:844}})
  const errors=[]
  for(const p of [desktop,phone]) {
    p.setDefaultTimeout(9500)
    p.on('pageerror',e=>errors.push(e.message))
  }
  const b=(p,name)=>p.getByRole('button',{name,exact:true})
  const choose=async(p,label)=>{
    await b(p,'Weitere Optionen').click()
    await b(p,'Layout').click()
    await b(p.getByRole('dialog'),label).click()
    await p.getByRole('dialog').waitFor({state:'hidden'})
  }
  const api=desktop.request
  const read=async()=>await (await api.get('/api/state')).json()
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const data=await read()
  const cup=data.tournaments[0],round=cup.rounds.at(-1),first=round.matches[2]
  round.sequential=true
  round.matches.push({id:'later',a:[cup.players[1]],b:[cup.players[2]],score:null},
    {id:'mine',a:first.a,b:[cup.players[4]],score:null})
  assert.ok((await api.put('/api/state',{data})).ok())
  const initial=await read()
  const {token}=await (await api.post('/api/auth/link',{data:{playerId:first.a[0]}})).json()
  assert.ok((await phone.request.post('/api/auth/redeem',{data:{token}})).ok())
  await desktop.goto('/#turnier/'+cup.id)
  await phone.goto('/#turnier/'+cup.id)
  await phone.locator('.my-turn').waitFor()
  await choose(desktop,'Kompakt')
  await desktop.locator('.fixture-row[data-now=true]').waitFor()
  assert.equal(await desktop.locator('.fixture-edit').count(),5)
  assert.equal(await phone.locator('html').getAttribute('data-layout'),'standard')
  await choose(phone,'Fokus')
  await phone.reload()
  const hero=phone.locator('.featured')
  await hero.getByText('Du bist dran!',{exact:true}).waitFor()
  assert.equal(await phone.locator('.fixture-edit').count(),2)
  assert.equal(await b(phone,'Spiel 4 – Ergebnis eintragen').count(),0)
  assert.deepEqual(await read(),initial)
  const ids=p=>p.locator('.fixture [data-react=match]').evaluateAll(nodes=>nodes.map(el=>el.dataset.target))
  assert.deepEqual(await ids(phone),[first.id,'later','mine',round.matches[0].id,round.matches[1].id])
  await b(phone,'Nur meine (1)').tap()
  assert.deepEqual(await ids(phone),[first.id,'mine',round.matches[0].id,round.matches[1].id])
  await b(phone,'Alle zeigen').tap()
  await b(phone,'Weitere Optionen').tap()
  await b(phone,'Dunkelmodus').tap()
  for (const width of [320,390,768,821,1180,1440]) {
    await phone.setViewportSize({width,height:844})
    await phone.evaluate(()=>document.fonts.ready)
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'layout width '+width)
    if (width<=768) {
      const box=await hero.locator('.fixture-edit').boundingBox()
      assert.ok(box.y+box.height<=(await phone.locator('.board-tabs').boundingBox()).y)
    }
  }
  await phone.setViewportSize({width:390,height:844})
  await hero.locator('.reaction').tap()
  await phone.locator('.emoji-picker button').first().tap()
  await hero.locator('.reaction-count').waitFor()
  await b(phone,'Spiel 3 – Ergebnis eintragen').tap()
  await b(phone,'5:2').tap()
  await b(phone,'5:2 speichern').tap()
  await hero.locator('[data-target=later]').waitFor()
  await desktop.locator('.fixture-row[data-now=true] [data-target=later]').waitFor()
  assert.deepEqual((await read()).tournaments[0].rounds.at(-1).matches[2].score,[5,2])
  assert.equal(await b(phone,'Spiel 3 – Ergebnis bearbeiten').count(),0)
  await b(desktop,'Spiel 3 – Ergebnis bearbeiten').click()
  await b(desktop,'4:5').click()
  await b(desktop,'4:5 speichern').click()
  await phone.locator('.fixture-result').filter({hasText:'4 : 5'}).waitFor()
  await b(desktop,'Vorherige Runde').click()
  assert.equal(await desktop.locator('.fixture[data-now=true]').count(),0)
  await b(desktop,'Nächste Runde').click()
  await b(desktop,'Dashboard').click()
  await desktop.locator('.tv-board').waitFor()
  assert.equal((await desktop.locator('.tv-board').boundingBox()).x,0)
  await b(desktop,'Dashboard schließen').click()
  await choose(desktop,'Standard')
  await desktop.reload()
  await desktop.locator('.match-card').first().waitFor()
  assert.equal(await desktop.locator('.fixture').count(),0)
  assert.deepEqual(errors,[])
})
