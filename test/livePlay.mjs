import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { queueDefaults } from '../src/schedule.ts'

test('Live counting synchronizes players and TV, preserves the real sides and only confirms once',async t=>{
  const root='scratch/live-play-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',root,demo:true,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const owner=await browser.newPage({baseURL})
  const tv=await browser.newPage({baseURL,viewport:{width:1366,height:850}})
  const phone=await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  const other=await browser.newPage({baseURL,viewport:{width:320,height:568},isMobile:true,hasTouch:true})
  const errors=[]
  for (const p of [owner,tv,phone,other]) {
    p.setDefaultTimeout(10500)
    p.on('pageerror',e=>errors.push(e.message))
  }
  const b=(p,name)=>p.getByRole('button',{name,exact:true})
  const api=owner.request
  const state=async()=>await (await api.get('/api/state')).json()
  const login=async(p,id)=>{
    const {token}=await (await api.post('/api/auth/link',{data:{playerId:id}})).json()
    assert.ok((await p.request.post('/api/auth/redeem',{data:{token}})).ok())
  }
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const initial=await state()
  const cup=initial.tournaments[0]
  initial.tournaments.push({...cup,id:'challenge',name:'Duell',rounds:[],queue:{...queueDefaults,format:'single',challenge:true}})
  assert.ok((await api.put('/api/state',{data:initial})).ok())
  const before=await state()
  await login(phone,'demo-sarah')
  await login(other,'demo-anna')
  await tv.goto('/#dashboard/demo-cup')
  await tv.locator('.tv-duel').waitFor()
  await phone.goto('/#turnier/demo-cup')
  await owner.goto('/#turnier/demo-cup')
  const enter='Spiel 3 – Ergebnis eintragen'
  await b(phone,enter).tap()
  await b(phone,'Live zählen').tap()
  const goal=async(p,side)=>{
    const updated=p.waitForResponse(r=>r.request().method()==='POST' && r.url().includes('/api/live/'))
    await p.locator('.goal-pad.side-'+side).tap()
    assert.equal((await updated).status(),200)
  }
  await goal(phone,'a')
  await tv.locator('.tv-goal-flare').waitFor()
  await tv.locator('.tv-running').getByText('1',{exact:true}).waitFor()
  await b(owner,enter).click()
  await owner.locator('.goal-pad.side-a .big-score').getByText('1',{exact:true}).waitFor()
  assert.ok(await b(owner,'Endstand').isDisabled())
  await b(phone,'Seiten tauschen').tap()
  assert.ok(await phone.locator('.goal-pad').first().evaluate(e=>e.classList.contains('side-b')))
  await goal(phone,'b')
  await goal(phone,'a')
  await b(phone,'Schließen').tap()
  await phone.reload()
  await b(phone,enter).tap()
  await phone.locator('.goal-pad.side-a .big-score').getByText('2',{exact:true}).waitFor()
  for (const side of ['b','a','a','a']) await goal(phone,side)
  await b(phone,'5:2 bestätigen').waitFor()
  assert.ok(await phone.locator('.goal-pad').first().isDisabled())
  await b(phone,'Tor zurück').tap()
  await phone.getByText('Matchball',{exact:true}).waitFor()
  await goal(phone,'b')
  assert.deepEqual(await state(),before)
  await goal(phone,'a')
  await b(owner,'5:3 bestätigen').waitFor()
  await tv.locator('.tv-running').getByText('5',{exact:true}).waitFor()
  // The goal feed can switch to the next game before the full standings arrive.
  const pending=Promise.withResolvers()
  await tv.route('**/api/state',async route=>{
    await pending.promise
    await route.continue()
  })
  await b(phone,'5:3 bestätigen').tap()
  try {
    await tv.getByText('Wird aktualisiert',{exact:true}).waitFor()
    assert.ok(await tv.locator('.tv-running').getByText('5',{exact:true}).isVisible())
  } finally { pending.resolve() }
  await b(owner,'Schließen').click()
  await b(owner,'Spiel 3 – Ergebnis bearbeiten').waitFor()
  const after=await state()
  assert.deepEqual(after.tournaments[0].rounds.at(-1).matches[2].score,[5,3])
  assert.equal(after.version,before.version+1)
  await tv.locator('.tv-result').waitFor()
  // Challenge mode is opt-in. The invitation alone creates no match.
  for(const p of [phone,other])await p.goto('/#turnier/challenge')
  await phone.getByLabel('Gegner auswählen',{exact:true}).selectOption('demo-anna')
  await b(phone,'Herausfordern').tap()
  await b(other,'Annehmen').waitFor()
  assert.equal((await state()).tournaments[1].rounds.length,0)
  assert.ok(await other.getByRole('dialog').count()===0)
  assert.ok(await other.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await b(other,'Annehmen').tap()
  await b(phone,'Spiel 1 – Ergebnis eintragen').waitFor()
  await b(other,'Spiel 1 – Ergebnis eintragen').tap()
  await b(other,'2:5').tap()
  await b(other,'2:5 speichern').tap()
  await b(phone,'Herausfordern').waitFor()
  assert.deepEqual((await state()).tournaments[1].rounds[0].matches[0].score,[2,5])
  assert.deepEqual(errors,[])
})
