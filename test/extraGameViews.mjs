import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { queued, queueDefaults } from '../src/schedule.ts'
import { groupFixtures } from '../src/classic.ts'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const field = (page,name) => page.getByLabel(name,{exact:true})

async function openDevices(t){
  const root = 'scratch/extra-game-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:true,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const admin = await browser.newPage({baseURL,viewport:{width:1280,height:840}})
  const phone = await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:360,height:740}})
  const errors = []
  for (const page of [admin,phone]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror',err=>errors.push(err.message))
  }
  const api = admin.request
  const read = async () => (await api.get('/api/state')).json()
  const find = async id => (await read()).tournaments.find(t=>t.id===id)
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  t.after(()=>assert.deepEqual(errors,[]))
  const signIn = async playerId=>{
    const {token}=await (await api.post('/api/auth/link',{data:{playerId}})).json()
    assert.ok((await phone.request.post('/api/auth/redeem',{data:{token}})).ok())
  }
  return {admin,phone,api,read,find,signIn}
}

test('a participant can delete an open game, but neither a live score nor a playoff',async t=>{
  const {admin,phone,api,read,find,signIn}=await openDevices(t)
  const state=await read()
  const [cup]=state.tournaments
  const [a,b,c]=cup.players
  const groups=[[[a],[b],[c]]]
  const matches=groupFixtures(groups).map((sides,i)=>({...sides,id:'group-'+i,score:i?[5,2]:null}))
  state.tournaments.push({id:'classic',name:'Pokal',kind:'day',date:cup.date,finished:false,
    registration:false,players:[a,b,c],classic:{format:'single',groupCount:1,qualifiers:2,groups},
    rounds:[{id:'groups',date:cup.date,sequential:true,matches}]})
  const seed=await api.put('/api/state',{data:state})
  assert.ok(seed.ok(),await seed.text())
  await phone.setViewportSize({width:320,height:710})
  const path='/#turnier/'+cup.id
  await Promise.all([phone.goto(path),admin.goto(path)])
  await phone.locator('.match-card').first().waitFor()
  const remove=page=>page.locator('.match-card .delete-game')
  assert.equal(await remove(phone).count(),0)
  await signIn(a)
  await phone.reload()
  await remove(phone).waitFor()
  const current=queued(cup)[0]
  assert.ok(![...current.a,...current.b].includes(a))
  const confirm=phone.getByRole('dialog',{name:'Spiel löschen?',exact:true})
  await remove(phone).tap()
  assert.equal(await confirm.locator('.person').count(),current.a.length+current.b.length)
  assert.ok(await confirm.evaluate(d=>d.scrollWidth<=d.clientWidth))
  if(process.env.EXTRA_SHOTS) await phone.screenshot({path:'scratch/extra-game-shots/confirm.png'})
  await button(confirm,'Abbrechen').tap()
  assert.deepEqual((await find(cup.id)).rounds,cup.rounds)
  await remove(phone).tap()
  const livePath='/api/live/'+cup.id
  const goal=async action=>{
    const {matchId,revision}=await (await api.get(livePath)).json()
    assert.ok((await api.post(livePath,{data:{action,matchId,revision}})).ok())
  }
  await goal('a')
  await button(confirm,'Spiel löschen').tap()
  await confirm.waitFor({state:'hidden'})
  await phone.locator('.live-digits').first().waitFor()
  assert.equal(await remove(phone).count(),0)
  assert.deepEqual((await find(cup.id)).rounds,cup.rounds)
  await goal('undo')
  await remove(phone).waitFor()
  await button(phone,'Alle Spiele').tap()
  await phone.locator('.games-table .delete-game').tap()
  await button(confirm,'Spiel löschen').tap()
  await confirm.waitFor({state:'hidden'})
  await remove(admin).waitFor({state:'hidden'})
  assert.deepEqual(queued(await find(cup.id)),[])
  await Promise.all([phone.goto('/#turnier/classic'),admin.goto('/#turnier/classic')])
  await remove(phone).tap()
  await button(confirm,'Spiel löschen').tap()
  await confirm.waitFor({state:'hidden'})
  await button(admin,'Playoffs ansehen').click()
  await button(admin,'Finale starten').click()
  await button(admin.getByRole('dialog'),'Starten').click()
  for (const page of [phone,admin]) {
    await page.locator('.ko-games .match-card').waitFor()
    assert.equal(await remove(page).count(),0)
    await button(page,'Alle Spiele').click()
    await page.locator('.games-table tbody tr').first().waitFor()
    assert.equal(await page.locator('.games-table .delete-game').count(),0)
    assert.equal(await page.locator('.games-table tbody tr').count(),3)
  }
})

test('inserting games before a draw and mid-round preserves the schedule, turn and result entry',async t=>{
  const {admin,phone,api,read,find,signIn}=await openDevices(t)
  const state = await read()
  const source = state.tournaments[0]
  const [a,b,c,d] = source.players
  const cup=(id,name,options)=>({id,name,kind:'day',date:source.date,finished:false,players:[a,b,c,d],rounds:[],...options})
  state.tournaments.push(
    cup('classic','Pokal',{classic:{format:'single',groupCount:1,qualifiers:2}}),
    cup('king','Tischkönig',{queue:{...queueDefaults,king:true,mode:'rolling',window:1,format:'single',running:true}}),
    cup('duel','Duell',{queue:{...queueDefaults,challenge:true,format:'single'}}),
    cup('rolling','Sommerliga',{queue:{...queueDefaults,mode:'rolling',window:2,limit:2,running:true}}),
  )
  const saved=await api.put('/api/state',{data:state})
  assert.ok(saved.ok(),await saved.text())
  await signIn(a)
  await phone.goto('/#turnier/'+source.id)
  await phone.locator('.match-card').first().waitFor()
  assert.equal(await button(phone,'Spiel einschieben').count(),0)
  const dialog=admin.getByRole('dialog')
  const insert=async(id,left,right,mobile=false)=>{
    await admin.goto('/#turnier/'+id)
    const cup=await find(id)
    await admin.getByRole('heading',{name:cup.name,level:1,exact:true}).waitFor()
    if(mobile) await button(admin,'Turnieroptionen').click()
    await button(mobile?dialog:admin,'Spiel einschieben').click()
    const label=left.length+right.length===2?'Einzel gegen Einzel':left.length+right.length===3?'Einzel gegen Doppel':'Doppel gegen Doppel'
    await button(dialog,label).click()
    if(left.length>right.length) await button(dialog,'Seiten tauschen').click()
    const submit=button(dialog,'Als Nächstes einplanen')
    assert.ok(await submit.isDisabled())
    for(const [team,ids] of [['A',left],['B',right]]) for(const [j,value] of ids.entries()) {
      await field(dialog,'Team '+team+', Spieler '+(j+1)).selectOption(value)
    }
    assert.ok(await field(dialog,'Team B, Spieler 1').locator('option[value="'+left[0]+'"]').isDisabled())
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
    if(process.env.EXTRA_SHOTS) await admin.screenshot({path:'scratch/extra-game-shots/dialog-'+id+'.png'})
    await submit.click()
    await dialog.waitFor({state:'hidden'})
    await admin.locator('.extra-list .match-card').first().waitFor()
    const updated=await find(id)
    assert.deepEqual(updated.rounds,cup.rounds)
    const [now,...later]=queued(updated)
    assert.deepEqual([now.a,now.b],[left,right])
    assert.deepEqual(later,queued(cup))
    assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(process.env.EXTRA_SHOTS) await admin.screenshot({path:'scratch/extra-game-shots/plan-'+id+'.png'})
  }
  await insert(source.id,[a],[b,c])
  await phone.locator('.extra-list .my-turn').waitFor()
  if(process.env.EXTRA_SHOTS) await phone.screenshot({path:'scratch/extra-game-shots/player.png'})
  await button(phone,'Zusatzspiel Z1 – Ergebnis eintragen').click()
  const sheet=phone.getByRole('dialog')
  await button(sheet,'5:2').click()
  await button(sheet,'5:2 speichern').click()
  await sheet.waitFor({state:'hidden'})
  await admin.locator('.extra-list').waitFor({state:'hidden'})
  const after=await find(source.id)
  assert.deepEqual(after.rounds,source.rounds)
  assert.deepEqual(queued(after),queued(source))
  await button(admin,'Alle Spiele').click()
  await field(admin,'Nach Runde filtern').selectOption(':extra')
  assert.equal(await admin.locator('.games-table tbody tr').count(),1)
  await admin.locator('.games-table').getByText('5 : 2',{exact:true}).waitFor()
  await button(admin,'Spielplan').click()
  await admin.setViewportSize({width:320,height:710})
  await insert('classic',[a,b],[c,d],true)
  await button(admin,'Gruppen auslosen').waitFor()
  await insert('duel',[d,c],[b],true)
  await insert('king',[b],[d],true)
  await admin.setViewportSize({width:1280,height:840})
  await insert('rolling',[a,b],[c,d])
  await button(admin,'Alle Spiele').click()
  const rows=admin.locator('.games-table tbody tr')
  assert.equal(await rows.count(),3)
  assert.deepEqual(await rows.locator('td:first-child b').allTextContents(),['Z1','#1','#2'])
  assert.deepEqual(await rows.locator('.game-state').allTextContents(),['Warteschlange 1','Warteschlange 2','Warteschlange 3'])
})

test('the organiser resumes a player and grants or withdraws insertion rights on the live plan',async t=>{
  const {admin,phone,read,find,signIn}=await openDevices(t)
  const [cup]=(await read()).tournaments
  await signIn('demo-sarah')
  await admin.setViewportSize({width:320,height:710})
  const plan='/#turnier/'+cup.id
  await Promise.all([admin.goto(plan),phone.goto(plan)])
  await phone.locator('.match-card.my-turn').waitFor()
  const insert=page=>button(page,'Spiel einschieben')
  assert.equal(await insert(phone).count(),0)
  await insert(admin).waitFor()
  await button(phone,'Spielermenü').tap()
  await button(phone,'Pause starten').tap()
  await phone.locator('.profile-btn[data-paused="true"]').waitFor()
  const resume=button(admin,'Sarah Klein wieder aktivieren')
  await resume.waitFor()
  assert.deepEqual(queued(await find(cup.id)),[])
  assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  if(process.env.EXTRA_SHOTS) await admin.screenshot({path:'scratch/extra-game-shots/admin.png'})
  await resume.click()
  await resume.waitFor({state:'hidden'})
  await phone.locator('.profile-btn[data-paused="false"]').waitFor()
  await phone.locator('.match-card.my-turn').waitFor()
  assert.deepEqual(queued(await find(cup.id)),queued(cup))
  const options=admin.getByRole('dialog')
  const grant=async enabled=>{
    await button(admin,'Turnieroptionen').click()
    await button(options,'Turnier & Spielplanung').click()
    const toggle=options.getByRole('switch',{name:'Spieler dürfen Spiele einschieben',exact:true})
    assert.equal(await toggle.isChecked(),!enabled)
    await toggle.click()
    if(process.env.EXTRA_SHOTS && enabled) await admin.screenshot({path:'scratch/extra-game-shots/options.png'})
    await button(options,'Speichern').click()
    await options.waitFor({state:'hidden'})
    assert.equal(!!(await find(cup.id)).playerExtraGames,enabled)
  }
  await grant(true)
  await insert(phone).waitFor()
  for(const page of [phone,admin]){
    const box=await insert(page).boundingBox()
    assert.ok(box.height>=40 && box.y+box.height<=(await page.locator('.rounds').boundingBox()).y)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  if(process.env.EXTRA_SHOTS) await phone.screenshot({path:'scratch/extra-game-shots/player.png'})
  await button(phone,'Alle Spiele').tap()
  assert.equal(await insert(phone).count(),0)
  await button(phone,'Spielplan').tap()
  const form=phone.getByRole('dialog')
  async function pick(){
    await insert(phone).tap()
    await field(form,'Team A, Spieler 1').selectOption('demo-lena')
    await field(form,'Team B, Spieler 1').selectOption('demo-jonas')
  }
  await pick()
  await button(form,'Als Nächstes einplanen').tap()
  await form.waitFor({state:'hidden'})
  await admin.locator('.extra-list .match-card').waitFor()
  const saved=await find(cup.id)
  assert.deepEqual(saved.rounds,cup.rounds)
  assert.deepEqual(queued(saved),[saved.extraGames[0],...queued(cup)])
  assert.equal(await phone.locator('.extra-list .score-access').count(),0)
  // Withdrawal takes effect even on a different device with a form already open.
  await pick()
  await grant(false)
  await button(form,'Als Nächstes einplanen').tap()
  await form.waitFor({state:'hidden'})
  await insert(phone).waitFor({state:'hidden'})
  assert.deepEqual((await find(cup.id)).extraGames,saved.extraGames)
  assert.ok(await insert(admin).isVisible())
})
