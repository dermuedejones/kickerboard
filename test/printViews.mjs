import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (scope,name) => scope.getByRole('button',{name,exact:true})

test('Admins can preview certificates, results, rankings and printable tournament sheets while standard profiles cannot',async t=>{
  const root='scratch/print-ui-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const guest=await browser.newPage({baseURL})
  const admin=await browser.newPage({baseURL,viewport:{width:360,height:740}})
  const errors=[]
  for (const page of [guest,admin]) {
    page.setDefaultTimeout(15000)
    page.on('pageerror',err=>errors.push(err.message))
  }
  assert.ok((await admin.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const state=async()=> (await (await admin.request.get('/api/state')).json())
  const before=await state()
  const dialog=admin.getByRole('dialog',{name:'Druckvorschau'})
  const paper=dialog.locator('.print-paper')
  const words=async()=> (await paper.locator('text').allTextContents()).join(' ')
  const preview=async(trigger,title)=>{
    await trigger.click()
    await dialog.getByRole('img',{name:title+' · Seite 1'}).waitFor()
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
    assert.ok(await button(dialog,'Drucken').isVisible())
    assert.ok(await button(dialog,'PDF herunterladen').isVisible())
  }
  const close=async()=>{
    await button(dialog,'Schließen').click()
    await dialog.waitFor({state:'hidden'})
  }
  async function download(title,pages) {
    const [file]=await Promise.all([
      admin.waitForEvent('download'),button(dialog,'PDF herunterladen').click()
    ])
    assert.ok(file.suggestedFilename().startsWith(title+'-'))
    assert.ok(file.suggestedFilename().endsWith('.pdf'))
    const doc=await PDFDocument.load(await readFile(await file.path()))
    assert.equal(doc.getTitle(),title)
    assert.equal(doc.getPageCount(),pages)
    for (const page of doc.getPages()) {
      assert.deepEqual([Math.round(page.getWidth()),Math.round(page.getHeight())],[595,842])
    }
  }

  for (const [hash,selector] of [['spieler','.player-card'],['ranglisten/demo-cup','.rankings tbody tr'],['turnier/demo-cup','.match-card']]) {
    await guest.goto('/#'+hash)
    await guest.locator(selector).first().waitFor()
    assert.equal(await guest.locator('.print-trigger').count(),0)
  }
  await button(guest,'Alle Spiele').click()
  await guest.locator('.games-table tr').first().waitFor()
  assert.equal(await guest.locator('.print-trigger').count(),0)

  await admin.goto('/#spieler')
  await preview(button(admin,'Spielerzertifikat für Jonas Weber'),'Spielerzertifikat')
  const scope=dialog.getByLabel('Statistik für Zertifikat')
  assert.equal(await scope.inputValue(),'demo-cup')
  assert.match(await words(),/Feierabend-Cup.*Jonas Weber.*20:10/)
  const quote=dialog.locator('.print-quote p')
  const original=await quote.textContent()
  assert.ok((await words()).includes(original))
  await button(dialog,'Neuer Spruch').click()
  const next=await quote.textContent()
  assert.notEqual(next,original)
  assert.ok((await words()).includes(next))
  await button(dialog,'Vorheriger Spruch').click()
  assert.equal(await quote.textContent(),original)
  await scope.selectOption('')
  assert.match(await words(),/Gesamtwertung.*Noch keine gewerteten Spiele/)
  await scope.selectOption('demo-cup')
  assert.ok((await words()).includes(original))
  await download('Spielerzertifikat',1)
  await close()

  await admin.setViewportSize({width:1280,height:840})
  await admin.goto('/#ranglisten/demo-cup')
  await button(admin,'Einzel').click()
  await preview(button(admin,'Rangliste drucken'),'Rangliste')
  assert.match(await words(),/Feierabend-Cup.*Einzel.*Jonas Weber/)
  await close()

  await admin.goto('/#turnier/demo-cup')
  await button(admin,'Alle Spiele').click()
  const rows=admin.locator('.games-table tbody tr')
  await rows.first().waitFor()
  const row=n=>rows.filter({has:admin.getByText('#'+n,{exact:true})})
  assert.equal(await row(12).locator('.print-match').count(),0)
  await preview(row(1).locator('.print-match'),'Spielergebnis')
  assert.match(await words(),/Spiel #1.*Jonas Weber.*Lena Hoffmann.*Anna Fischer.*Tim Schneider.*Endstand 5 : 1/)
  await close()

  await button(admin,'Turnieroptionen').click()
  await preview(button(admin,'Turnierbogen drucken'),'Turnierbogen')
  assert.match(await words(),/#12.*Offen/)
  const nav=dialog.locator('.print-navigation')
  const count=Number((await nav.textContent()).match(/von (\d+)/)[1])
  assert.ok(count>1)
  await button(dialog,'Nächste Seite').click()
  await dialog.getByRole('img',{name:'Turnierbogen · Seite 2'}).waitFor()
  assert.match(await words(),/Spielerwertung/)
  // Both export paths need all pages, even with page two on screen.
  await download('Turnierbogen',count)
  const printed=await PDFDocument.load(await admin.pdf({preferCSSPageSize:true}))
  assert.equal(printed.getPageCount(),count)
  await button(dialog,'Vorherige Seite').click()
  await dialog.getByLabel('Nur Spiele mit Ergebnis').check()
  await dialog.getByLabel('Tabellen anhängen').uncheck()
  assert.match(await words(),/#11/)
  assert.doesNotMatch(await words(),/#12|Spielerwertung/)
  assert.match(await nav.textContent(),/Seite 1 von 1/)
  await close()
  assert.deepEqual(await state(),before)
  assert.deepEqual(errors,[])
})
