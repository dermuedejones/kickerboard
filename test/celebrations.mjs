import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('Dashboard celebrations opt in, distinguish goals from undo, and introduce the next game once',async t=>{
  const root='scratch/celebrations-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',root,demo:true,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const api=(await browser.newContext({baseURL})).request
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const state=await (await api.get('/api/state')).json()
  const [cup]=state.tournaments
  const match=cup.rounds.at(-1).matches.at(-1)
  const next={id:'next',a:['demo-jonas'],b:['demo-lena'],score:null}
  cup.rounds.push({id:'later',date:cup.date,matches:[next]})
  assert.ok((await api.put('/api/state',{data:state})).ok())

  const path='/api/live/'+cup.id
  let live=await (await api.get(path)).json()
  assert.equal(live.matchId,match.id)
  async function count(action) {
    const data={action,matchId:live.matchId,revision:live.revision}
    const res=await api.post(path,{data})
    assert.equal(res.status(),200)
    live=await res.json()
  }
  const page=await browser.newPage({baseURL,viewport:{width:1440,height:900}})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  // Observe real playback calls without stubbing the Web Audio graph.
  await page.addInitScript(()=>{
    window.audioStarts=0
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args) {
      const result=start.apply(this,args)
      window.audioStarts++
      return result
    }
  })
  const starts=()=>page.evaluate(()=>window.audioStarts)
  const show=page.locator('.arena-show')
  const cue=kind=>page.locator('.arena-show[data-cue="'+kind+'"]')
  const running=page.locator('.tv-running')
  const paint=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const settled=async()=>{
    const poll=await page.waitForResponse(r=>r.url()===baseURL+path)
    await poll.finished()
    await paint()
  }
  await page.goto('/#dashboard/'+cup.id)
  await page.locator('.tv-duel').waitFor()
  await settled()
  assert.equal(await starts(),0)
  assert.ok(await show.isHidden())
  await count('a')
  await running.filter({hasText:/1\s*:\s*0/}).waitFor()
  assert.equal(await starts(),0)
  assert.ok(await show.isHidden())
  await count('undo')
  await running.waitFor({state:'hidden'})

  await page.getByRole('button',{name:'Ton und Effekte'}).click()
  const dialog=page.getByRole('dialog')
  const sound=dialog.getByRole('checkbox',{name:'Stadionton'})
  const effects=dialog.getByRole('checkbox',{name:'Vollbild-Effekte'})
  assert.ok(!await sound.isChecked())
  assert.ok(!await effects.isChecked())
  await sound.check()
  await effects.check()
  const volume=dialog.getByRole('slider',{name:'Lautstärke'})
  await volume.press('End')
  const max=Number(await volume.inputValue())
  await volume.press('ArrowLeft')
  const selected=await volume.inputValue()
  assert.ok(Number(selected)<max)
  assert.equal(await starts(),0,'enabling sound must not play an old event')
  const before=await (await api.get('/api/state')).json()
  await dialog.getByRole('button',{name:'Sieg',exact:true}).click()
  await cue('win').waitFor()
  await page.waitForFunction(()=>window.audioStarts>0)
  await page.keyboard.press('Escape')
  await dialog.waitFor()
  assert.deepEqual(await (await api.get('/api/state')).json(),before,'previews never record scores')
  await dialog.getByRole('button',{name:'Fertig'}).click()
  await dialog.waitFor({state:'hidden'})
  const baseline=await starts()
  await count('a')
  const goal=cue('goal')
  await goal.waitFor()
  assert.match(await goal.locator('[data-spot="true"]').textContent(),/Sarah/)
  assert.match(await goal.textContent(),/1\s*:\s*0/)
  await page.waitForFunction(n=>window.audioStarts>n,baseline)
  const afterGoal=await starts()
  await count('undo')
  await running.waitFor({state:'hidden'})
  await paint()
  assert.ok(await goal.isHidden(),'undo clears the active celebration immediately')
  await settled()
  assert.equal(await starts(),afterGoal,'undo must be silent')

  for (const action of 'ababaaa') await count(action)
  await running.filter({hasText:/5\s*:\s*2/}).waitFor()
  await goal.filter({hasText:/5\s*:\s*2/}).waitFor()
  await page.waitForFunction(n=>window.audioStarts>n,afterGoal)
  assert.ok(await cue('win').isHidden(),'an unconfirmed score is not a win')
  const beforeConfirmation=await starts()
  const data={match,tournamentId:cup.id,score:[5,2],liveRevision:live.revision}
  assert.ok((await api.patch('/api/score',{data})).ok())
  const win=cue('win')
  await win.waitFor()
  assert.match(await win.locator('[data-spot="true"]').textContent(),/Sarah/)
  assert.match(await win.textContent(),/5\s*:\s*2/)
  await page.waitForFunction(n=>window.audioStarts===n+1,beforeConfirmation)
  const intro=cue('intro')
  await intro.waitFor()
  assert.match(await intro.textContent(),/Jonas/)
  assert.match(await intro.textContent(),/Lena/)
  await page.waitForFunction(n=>window.audioStarts===n+2,beforeConfirmation)
  await page.reload()
  await page.locator('.tv-matchup[data-match="next"]').waitFor()
  await settled()
  assert.ok(await show.isHidden(),'reload must not replay old celebrations')
  assert.equal(await starts(),0)
  await page.getByRole('button',{name:'Ton und Effekte'}).click()
  assert.ok(!await sound.isChecked(),'sound needs a fresh user gesture on reload')
  assert.ok(await effects.isChecked())
  assert.equal(await volume.inputValue(),selected)
  assert.deepEqual(errors,[])
})
