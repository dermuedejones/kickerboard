import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { classicWinner, nextFixtures } from '../src/classic.ts'

// Use the same progression and server validation as a tournament played by hand.
function doubles(players,date,count,finished) {
  const teams=Array.from({length:count},(_,i)=>players.slice(2*i,2*i+2).map(p=>p.id))
  const groups=Array.from({length:count/4},(_,i)=>teams.slice(4*i,4*i+4))
  const id='cup-'+count
  const cup={id,name:'Flutlicht-Cup '+count,kind:'day',date,finished,registration:false,
    players:teams.flat(),classic:{format:'double',groupCount:groups.length,qualifiers:4,groups},rounds:[]}
  for(let stage=0;stage<=Math.log2(count);stage++) {
    const fixtures=nextFixtures(cup)
    const round=id+'-round-'+stage
    const matches=fixtures.map((m,i)=>({...m,id:round+'-'+i,
      score:!finished && fixtures.length===1 ? null : i%2 ? [i%5,5] : [5,i%5]}))
    cup.rounds.push({id:round,date,sequential:stage===0,matches})
  }
  return cup
}

const button=(p,name)=>p.getByRole('button',{name,exact:true})
const bracket=p=>p.locator('.classic-bracket:visible').last()
const scroll=p=>bracket(p).locator('.ko-scroll')
const noOverflow=async p=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))

async function open(p,cup) {
  await p.goto('/#turnier/'+cup.id)
  await bracket(p).locator('.ko-pair').first().waitFor()
  await p.evaluate(()=>document.fonts.ready)
}

// A card can intersect the viewport while its score or a team is clipped.
// Measure the entire card, accounting for the sticky stage headings.
async function geometry(p) {
  return scroll(p).evaluate(el=>{
    const frame=el.getBoundingClientRect()
    const cards=[...el.querySelectorAll('.ko-pair')]
    const visible=cards.filter(card=>{
      const box=card.getBoundingClientRect()
      const title=card.closest('.ko-stage').querySelector('h3').getBoundingClientRect()
      return box.left>=frame.left-1 && box.right<=frame.right+1 &&
        box.top>=Math.max(frame.top,title.bottom)-1 && box.bottom<=frame.bottom+1
    })
    return {
      visible:visible.length,width:cards[0].getBoundingClientRect().width,
      x:el.scrollLeft,y:el.scrollTop,extraWidth:el.scrollWidth-el.clientWidth,
      extraHeight:el.scrollHeight-el.clientHeight,
      onscreen:frame.top>=-1 && frame.bottom<=innerHeight+1 && frame.left>=-1 && frame.right<=innerWidth+1,
      stages:[...el.querySelectorAll('.ko-stage')].map(col=>visible.includes(col.querySelector('.ko-pair'))),
    }
  })
}

async function fits(t,p,count,fullscreen=false) {
  await t.waitFor(async()=>{
    const g=await geometry(p)
    assert.equal(g.visible,count,JSON.stringify(g))
    assert.ok(g.extraWidth<=2 && g.extraHeight<=2,JSON.stringify(g))
    if(fullscreen) assert.ok(g.onscreen,JSON.stringify(g))
  })
  await noOverflow(p)
}

test('Playoff board with doubles on laptop, phone and spectator display',async t=>{
  const root='scratch/playoff-test-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,adminKey,root})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const admin=await browser.newContext({baseURL,viewport:{width:1366,height:768}})
  const api=admin.request
  assert.ok((await api.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const data=await (await api.get('/api/state')).json()
  const names=['Ida Wolf','Omar König','Nora Vogel','Leon Braun','Jule Sommer','Paul Neumann','Emil Koch']
  while(data.players.length<32) {
    const i=data.players.length
    data.players.push({id:'extra-'+i,name:names.shift() || 'Spieler '+(i+1),image:''})
  }
  const date=data.tournaments[0].date
  const small=doubles(data.players,date,8,true)
  const large=doubles(data.players,date,16,false)
  const seeded=await api.put('/api/state',{data:{...data,tournaments:[small,large]}})
  assert.ok(seeded.ok(),await seeded.text())
  const errors=[]
  async function page(t,phone=false) {
    const p=phone ? await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:390,height:844}})
      : await admin.newPage()
    t.after(()=>p.close())
    p.setDefaultTimeout(9000)
    p.on('pageerror',err=>errors.push(err.message))
    return p
  }
  async function champions(p,ids) {
    const card=bracket(p).locator('.ko-champion')
    for (const id of ids) await card.getByText(data.players.find(player=>player.id===id).name,{exact:true}).waitFor()
  }

  await t.test('Eight teams fit without internal scrolling, including in fullscreen',async t=>{
    const p=await page(t)
    await open(p,small)
    assert.equal(await bracket(p).locator('button.ko-pair').count(),7)
    await fits(t,p,7)
    await champions(p,classicWinner(small))
    await button(p,'K.-o.-Baum im Vollbild').click()
    await button(p,'Vollbild beenden').waitFor()
    await fits(t,p,7,true)
    await champions(p,classicWinner(small))
    await button(p,'Vollbild beenden').click()
    await button(p,'K.-o.-Baum im Vollbild').waitFor()
    await fits(t,p,7)
  })

  await t.test('Sixteen teams can be enlarged, scrolled and fitted again',async t=>{
    const p=await page(t)
    await open(p,large)
    await button(p,'Einpassen').click()
    await fits(t,p,15)
    const fitted=await geometry(p)
    for(let i=0;i<3;i++) await button(p,'Vergrößern').click()
    await t.waitFor(async()=>assert.ok((await geometry(p)).extraHeight>80))
    const zoomed=await geometry(p)
    assert.ok(zoomed.width>fitted.width)
    await scroll(p).hover()
    await p.mouse.wheel(0,zoomed.y>50 ? -160 : 160)
    await t.waitFor(async()=>assert.ok(Math.abs((await geometry(p)).y-zoomed.y)>20))
    // Dragging across a fixture should move the tree without opening a score editor.
    const frame=await scroll(p).boundingBox()
    const x=frame.x+frame.width/2,y=frame.y+frame.height/2
    await p.mouse.move(x,y)
    await p.mouse.down()
    await p.mouse.move(x+(zoomed.x>60 ? 90 : -90),y,{steps:6})
    await p.mouse.up()
    await t.waitFor(async()=>assert.ok(Math.abs((await geometry(p)).x-zoomed.x)>45))
    assert.equal(await p.getByRole('dialog').count(),0)
    await button(p,'Verkleinern').click()
    await t.waitFor(async()=>assert.ok((await geometry(p)).width<zoomed.width))
    await button(p,'Einpassen').click()
    await fits(t,p,15)
  })

  await t.test('The round picker brings the requested match fully into view on a phone',async t=>{
    const p=await page(t,true)
    await open(p,small)
    const jump=p.getByLabel('Zur K.-o.-Runde springen')
    const stages=['Viertelfinale','Halbfinale','Finale']
    assert.equal(await bracket(p).locator('button.ko-pair').count(),0)
    const positions=[]
    for(const i of [0,2,1]) {
      await jump.selectOption({label:stages[i]})
      await t.waitFor(async()=>assert.ok((await geometry(p)).stages[i],stages[i]))
      positions.push((await geometry(p)).x)
      await noOverflow(p)
    }
    assert.ok(positions[0]<positions[2] && positions[2]<positions[1])
  })

  await t.test('Dashboard remains read-only for an admin and receives the winning team live',async t=>{
    const p=await page(t)
    await p.goto('/#dashboard/'+large.id)
    await button(p,'K.-o.-Baum anzeigen').click()
    const tree=bracket(p)
    await tree.waitFor()
    assert.equal(await tree.locator('.ko-pair').count(),15)
    assert.equal(await tree.locator('button.ko-pair').count(),0)
    await tree.locator('.ko-pair').last().click()
    assert.equal(await p.getByRole('dialog').count(),0)
    const match=large.rounds.at(-1).matches[0]
    const scored=await api.patch('/api/score',{data:{tournamentId:large.id,match,score:[3,5]}})
    assert.ok(scored.ok(),await scored.text())
    await champions(p,match.b)
    assert.equal(await tree.locator('button.ko-pair').count(),0)
    await noOverflow(p)
    await button(p,'Tabelle anzeigen').click()
    await p.locator('.tv-standings').waitFor()
    assert.equal(await tree.count(),0)
  })

  await t.test('Dashboard rotates after 24 and 12 seconds, pins a manual choice and resumes on request',async t=>{
    const p=await page(t)
    await p.clock.install()
    await p.goto('/#dashboard/'+small.id)
    const tree=bracket(p)
    const show=button(p,'K.-o.-Baum anzeigen')
    const resume=button(p,'Ansichtswechsel fortsetzen')
    await show.waitFor()
    await p.clock.fastForward(21000)
    assert.equal(await tree.count(),0)
    await p.clock.fastForward(4000)
    await tree.waitFor()
    await fits(t,p,7,true)
    await p.clock.fastForward(10000)
    assert.ok(await tree.isVisible())
    await p.clock.fastForward(3000)
    await show.waitFor()
    assert.equal(await tree.count(),0)
    await show.click()
    await resume.waitFor()
    await p.clock.fastForward(26000)
    assert.ok(await tree.isVisible())
    await resume.click()
    await button(p,'Ansichtswechsel pausieren').waitFor()
    await p.clock.fastForward(13000)
    await show.waitFor()
    assert.equal(await tree.count(),0)
  })
  assert.deepEqual(errors,[])
})
