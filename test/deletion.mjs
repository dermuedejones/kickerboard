import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { rankings } from '../src/elo.ts'

const button = (page, name) => page.getByRole('button', { name, exact:true })
const filter = (page, name) => page.getByLabel(name, { exact:true })

test('deleting a tournament updates open Elo views and profiles, even when only the demo remains', async t => {
  const root = 'scratch/deletion-dist'
  await build({ build: { outDir:root }, logLevel:'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database:':memory:', demo:true, root, adminKey })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(()=>browser.close())
  const admin = await browser.newPage({baseURL})
  const phone = await browser.newPage({baseURL, isMobile:true, hasTouch:true, viewport:{width:390,height:844}})
  const viewer = await browser.newPage({baseURL})
  for (const page of [admin,phone,viewer]) page.setDefaultTimeout(12000)
  assert.ok((await admin.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const state = await (await admin.request.get('/api/state')).json()
  const [a,b,c,d,e] = state.tournaments[0].players
  const name = id => state.players.find(p=>p.id===id).name
  const kept = {
    id:'keep', name:'Sommercup', date:'2021-06-05', kind:'day', players:[a,b,c,d], finished:true,
    rounds:[{id:'kept',date:'2021-06-05',sequential:true,matches:[
      {id:'singles',a:[a],b:[b],score:[5,0]},
      {id:'doubles',a:[c,d],b:[a,b],score:[5,1]},
      {id:'mixed',a:[b],b:[c,d],score:[5,4]},
    ]}],
  }
  const removed = {
    id:'remove', name:'Winterliga', date:'2020-12-01', kind:'league', players:[a,b,c,d,e], finished:false,
    rounds:[
      {id:'early',date:'2020-12-01',matches:[{id:'old',a:[e],b:[a,b],score:[5,0]}]},
      {id:'late',date:'2021-01-03',sequential:true,matches:[
        {id:'game',a:[a],b:[e],score:[2,5]},
        {id:'pairs',a:[c,d],b:[a,e],score:[2,5]},
        {id:'queued',a:[e],b:[c],score:null},
      ]},
    ],
  }
  state.tournaments.push(kept,removed)
  assert.ok((await admin.request.put('/api/state',{data:state})).ok())
  const remaining = kept.rounds[0].matches
  async function checkRows(page,mode) {
    const expected = rankings(remaining,state.settings,mode).map(r=>[
      r.rank,name(r.id),r.played,r.wins,r.losses,r.goalsFor+':'+r.goalsAgainst,r.rating,
    ].map(String))
    const actual = await page.locator('.ranking-panel tbody tr').evaluateAll(rows=>rows.map(tr=>{
      const cells = [...tr.cells].map(cell=>cell.textContent)
      return [cells[0],tr.querySelector('.person').title,...cells.slice(2,6),cells.at(-1)]
    }))
    assert.deepEqual(actual,expected)
  }
  async function remove(cup,summary) {
    await admin.goto('/#turnier/'+cup.id)
    await button(admin,'Turnieroptionen').click()
    await button(admin,'Turnier löschen').click()
    const dialog = admin.getByRole('dialog')
    await dialog.getByText(summary,{exact:false}).waitFor()
    await button(dialog,'Löschen').click()
    await admin.waitForURL(baseURL+'/#turniere')
  }
  await phone.goto('/#turnier/'+removed.id)
  await phone.getByRole('link',{ name:'Ranglisten',exact:true }).tap()
  const tournaments = phone.getByRole('link',{ name:'Turniere',exact:true })
  await phone.locator('.ranking-panel').waitFor()
  assert.equal(await tournaments.getAttribute('href'),'#turnier/'+removed.id)
  const removedYear = filter(phone,'Jahr').locator('option').filter({hasText:/^2020$/})
  await filter(phone,'Jahr').selectOption('2020')
  assert.equal(await removedYear.count(),1)
  await phone.getByText(name(e),{exact:true}).waitFor()
  await viewer.goto('/#ranglisten/remove')
  await button(viewer,'Doppel').click()
  await filter(viewer,'Jahr').selectOption('2021')
  await filter(viewer,'Jahresverlauf').selectOption('2')
  await viewer.getByText(name(e),{exact:true}).waitFor()

  await remove(removed,'4 Spiele (3 Ergebnisse)')
  await viewer.waitForURL(baseURL+'/#ranglisten')
  await removedYear.waitFor({state:'detached'})
  assert.equal(await tournaments.getAttribute('href'),'#turniere')
  for (const page of [phone,viewer]) {
    assert.equal(await filter(page,'Turnier filtern').inputValue(),'')
    assert.equal(await filter(page,'Jahr').inputValue(),'')
    assert.equal(await filter(page,'Jahresverlauf').count(),0)
    assert.equal(await page.locator('option[value="remove"]').count(),0)
  }
  await checkRows(viewer,'double')
  await checkRows(phone,'all')
  await filter(phone,'Jahr').selectOption('2021')
  await checkRows(phone,'all')
  await button(phone,'Einzel').tap()
  await checkRows(phone,'single')
  await button(phone,'Doppel').tap()
  await checkRows(phone,'double')
  await viewer.goto('/#spieler')
  const tile = id => viewer.locator('.player-tile').filter({hasText:name(id)})
  await tile(e).getByText('0 Spiele · 1000 Elo').waitFor()
  const shared = rankings(remaining,state.settings).find(r=>r.id===a)
  await tile(a).getByText(shared.played+' Spiele · '+shared.rating+' Elo').waitFor()

  await remove(kept,'3 Spiele (3 Ergebnisse)')
  await tile(a).getByText('0 Spiele · 1000 Elo').waitFor()
  await phone.getByText('Keine Ergebnisse',{exact:true}).waitFor()
  for (const mode of ['Gesamt','Einzel','Doppel']) {
    await button(phone,mode).tap()
    assert.equal(await phone.locator('.ranking-panel tbody tr').count(),0)
  }
  await phone.reload()
  await phone.getByText('Keine Ergebnisse',{exact:true}).waitFor()
  await filter(phone,'Turnier filtern').selectOption('demo-cup')
  await phone.locator('.ranking-panel tbody tr').first().waitFor()
})
