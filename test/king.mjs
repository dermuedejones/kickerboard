import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { queued } from '../src/schedule.ts'

test('A mobile organiser can create a winner-stays round, keep the winning team and switch modes between rounds',async t=>{
  const root='scratch/king-round-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,adminKey,root})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const p=await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:320,height:680}})
  p.setDefaultTimeout(7500)
  const errors=[]
  p.on('pageerror',err=>errors.push(err.message))
  assert.ok((await p.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const read=async()=>await (await p.request.get('/api/state')).json()
  const cup=async()=>(await read()).tournaments[0]
  const dialog=p.getByRole('dialog')
  const field=name=>dialog.getByLabel(name,{exact:true})
  const button=name=>p.getByRole('button',{name,exact:true})
  const submit=async name=>{
    await dialog.getByRole('button',{name,exact:true}).tap()
    await dialog.waitFor({state:'hidden'})
  }
  const plan=field('Spielplanung')
  const format=field('Standard-Spielform')
  const checkWidth=async()=>{
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if (await dialog.isVisible()) assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
  }

  await p.goto('/#turnier/demo-cup')
  await button('Turnieroptionen').tap()
  await button('Turnier & Spielplanung').tap()
  assert.ok(await plan.locator('option[value=king]').isDisabled())
  assert.ok(await plan.locator('option[value=challenge]').isDisabled())
  await submit('Abbrechen')

  await button('Neues Turnier').tap()
  await field('Turniername').fill('Königspokal')
  await dialog.locator('summary').filter({hasText:'Spielplanung'}).tap()
  await plan.selectOption('rolling')
  await field('Vorschau').fill('12')
  await plan.selectOption('king')
  assert.deepEqual(await format.locator('option').allTextContents(),['Einzel','Doppel'])
  assert.equal(await field('Vorschau').count(),0)
  await plan.selectOption('rolling')
  assert.equal(await field('Vorschau').inputValue(),'12')
  await plan.selectOption('king')
  await format.selectOption('double')
  await field('Strategie').selectOption('throughput')
  await field('Spiellimit').scrollIntoViewIfNeeded()
  await checkWidth()
  for (const name of ['Anna Fischer','Mia Becker','Max Berger','Sarah Klein','Lena Hoffmann','Jonas Weber']) {
    await dialog.getByText(name,{exact:true}).tap()
  }
  await submit('Turnier erstellen')
  await button('Runde starten').waitFor()
  const initial=await read()
  const settings=initial.tournaments[0].queue
  assert.ok(settings.king)
  assert.equal(settings.window,1)
  for(const bad of [{window:3},{format:'auto'},{format:'mixed'},{mode:'manual'},{challenge:true}]){
    const data=structuredClone(initial)
    Object.assign(data.tournaments[0].queue,bad)
    assert.equal((await p.request.put('/api/state',{data})).status(),400)
  }
  await button('Runde starten').tap()
  await button('Pausieren').waitFor()
  const first=(await cup()).rounds[0]
  assert.equal(first.king,true)
  assert.equal(first.matches.length,1)
  await button('Spielplanung').tap()
  assert.ok(await plan.isDisabled())
  assert.ok(await format.isDisabled())
  await submit('Abbrechen')
  await button('Spiel 1 – Ergebnis eintragen').tap()
  await button('4:5').tap()
  await submit('4:5 speichern')
  await button('Spiel 2 – Ergebnis eintragen').waitFor()
  await p.getByText('bleiben am Tisch',{exact:false}).waitFor()
  await checkWidth()
  const after=await cup()
  assert.equal(after.rounds[0].matches.length,2)
  const [next]=queued(after)
  assert.deepEqual(next.b,first.matches[0].b)
  assert.ok(next.a.every(id=>!first.matches[0].a.includes(id)))
  await p.reload()
  await button('Spiel 2 – Ergebnis eintragen').waitFor()
  assert.deepEqual(queued(await cup()),[next])
  await button('Runde beenden').tap()
  await submit('Runde beenden')
  await button('Spielplanung').tap()
  await plan.selectOption('manual')
  await submit('Speichern')
  const manual=await cup()
  assert.equal(manual.queue.mode,'manual')
  assert.equal(manual.queue.king,undefined)
  assert.equal(manual.rounds[0].ended,'admin')
  assert.deepEqual(manual.rounds[0].matches[0].score,[4,5])
  assert.equal(manual.rounds[0].matches[1].cancelled,true)
  await button('Turnieroptionen').tap()
  await button('Turnier & Spielplanung').tap()
  await plan.selectOption('challenge')
  assert.equal(await format.count(),0)
  assert.equal(await field('Strategie').count(),0)
  await submit('Speichern')
  const challenge=await cup()
  assert.ok(challenge.queue.challenge)
  assert.equal(challenge.queue.format,'single')
  assert.deepEqual(challenge.rounds,manual.rounds)
  assert.deepEqual(errors,[])
})
