import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const field = (page,name) => page.getByLabel(name,{exact:true})
const waitForLeader = (page,value) => page.waitForFunction(
  expected => document.querySelector('.rankings tbody tr:first-child td:last-child')?.textContent === expected,
  value,
)

test('local scoring, global Elo and live results stay independent on two devices', async t => {
  const root = 'scratch/tournament-scoring-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:false,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const admin = await browser.newPage({baseURL,viewport:{width:1280,height:900}})
  const phone = await browser.newPage({baseURL,isMobile:true,hasTouch:true,viewport:{width:320,height:680}})
  const errors = []
  for (const page of [admin,phone]) {
    page.setDefaultTimeout(15000)
    page.on('pageerror',err=>errors.push(err.message))
  }
  assert.ok((await admin.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const read = async () => (await admin.request.get('/api/state')).json()
  const dialog = admin.getByRole('dialog')
  const submit = async name => {
    await button(dialog,name).click()
    await dialog.waitFor({state:'hidden'})
  }

  await admin.goto('/#turniere')
  await button(admin,'Neues Turnier').click()
  await field(dialog,'Turniername').fill('Flutlicht-Cup')
  await dialog.locator('summary').filter({hasText:'Turnierwertung'}).click()
  await field(dialog,'K-Faktor').fill('101')
  await dialog.getByRole('alert').waitFor()
  await button(dialog,'Klassische Punkte').click()
  for (const player of ['Ella','Mika']) {
    await field(dialog,'Spielername').fill(player)
    await button(dialog,'Name hinzufügen').click()
  }
  await button(dialog,'Zur Auslosung').click()
  await submit('Turnier starten')
  const cup = (await read()).tournaments[0]
  assert.equal(cup.scoring.mode,'points')
  assert.equal(cup.scoring.elo.k,32)
  await phone.goto('/#ranglisten')
  await phone.getByText('Keine Ergebnisse',{exact:true}).waitFor()
  assert.equal(await button(phone,'Gesamtwertung').count(),0)
  await button(admin,'Spiel 1 – Ergebnis eintragen').click()
  await button(dialog,'5:1').click()
  await submit('5:1 speichern')
  await waitForLeader(admin,'3')
  await waitForLeader(phone,'1016')
  await button(admin,'Tabelle vergrößern').click()
  await dialog.getByText('Pkt.',{exact:true}).waitFor()
  await submit('Schließen')
  await button(admin,'Turnieroptionen').click()
  await button(dialog,'Turnierwertung').click()
  await dialog.getByText('Nur für „Flutlicht-Cup“').waitFor()
  await button(dialog,'Siegquote').click()
  await submit('Speichern')
  await waitForLeader(admin,'100 %')

  await admin.getByRole('link',{name:'Zur Rangliste'}).click()
  await button(admin,'Turnierwertung').click()
  await button(dialog,'Tordifferenz').click()
  await submit('Speichern')
  await waitForLeader(admin,'+4')
  assert.equal(await button(admin,'Gesamtwertung').count(),0)
  await button(admin,'Turnierwertung').click()
  await button(dialog,'Elo').click()
  await field(dialog,'K-Faktor').fill('64')
  await submit('Speichern')
  await waitForLeader(admin,'1032')
  assert.equal((await read()).settings.k,32)
  await field(admin,'Turnier filtern').selectOption('')
  await waitForLeader(admin,'1016')
  await button(admin,'Gesamtwertung').click()
  assert.equal(await field(dialog,'K-Faktor').inputValue(),'32')
  await field(dialog,'K-Faktor').fill('20')
  await submit('Speichern')
  await waitForLeader(admin,'1010')
  await waitForLeader(phone,'1010')
  await field(admin,'Turnier filtern').selectOption(cup.id)
  await waitForLeader(admin,'1032')
  await admin.setViewportSize({width:320,height:680})
  await button(admin,'Turnierwertung').click()
  assert.equal(await field(dialog,'K-Faktor').inputValue(),'64')
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await button(dialog,'Klassische Punkte').click()
  await submit('Speichern')
  await waitForLeader(admin,'3')
  assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))

  const winner = phone.locator('.rankings tbody tr:first-child .person')
  const previous = await winner.getAttribute('title')
  const change = async score => {
    const match = (await read()).tournaments[0].rounds[0].matches[0]
    assert.ok((await admin.request.patch('/api/score',{data:{tournamentId:cup.id,match,score}})).ok())
  }
  await change([0,5])
  await phone.locator('.rankings tbody tr:first-child .person[title="'+(previous === 'Ella' ? 'Mika' : 'Ella')+'"]').waitFor()
  await change(null)
  await phone.getByText('Keine Ergebnisse',{exact:true}).waitFor()
  await waitForLeader(admin,'–')
  await change([5,2])
  await waitForLeader(phone,'1010')
  await waitForLeader(admin,'3')
  assert.deepEqual(errors,[])
})
