import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('print grants are independent and revoking them also updates an open player preview',async t=>{
  const root='scratch/permission-print-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const admin=(await browser.newContext({baseURL})).request
  const phone=await browser.newPage({baseURL,viewport:{width:360,height:770},isMobile:true,hasTouch:true})
  phone.setDefaultTimeout(15000)
  const errors=[], downloads=[]
  phone.on('pageerror',err=>errors.push(err.message))
  phone.on('download',file=>downloads.push(file.suggestedFilename()))
  const playerId='demo-jonas'
  assert.ok((await admin.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const {token}=await (await admin.post('/api/auth/link',{data:{playerId}})).json()
  assert.ok((await phone.request.post('/api/auth/redeem',{data:{token}})).ok())
  let previous=[]
  async function grant(...permissions) {
    const response=await admin.post('/api/auth/permissions',{data:{playerId,permissions,previous}})
    assert.ok(response.ok(),await response.text())
    previous=permissions
  }
  const button=name=>phone.getByRole('button',{name,exact:true})
  const preview=phone.getByRole('dialog',{name:'Druckvorschau',exact:true})
  const paper=preview.locator('.print-paper')
  const closed=()=>preview.waitFor({state:'hidden'})
  const own=button('Spielerzertifikat für Jonas Weber')
  const other=button('Spielerzertifikat für Lena Hoffmann')
  await phone.goto('/#spieler')
  await phone.locator('.player-card').first().waitFor()
  assert.equal(await phone.locator('.print-trigger').count(),0)
  await grant('printOwnCertificate')
  await own.waitFor()
  assert.equal(await phone.locator('.player-card .print-trigger').count(),1)
  assert.equal(await other.count(),0)
  await own.tap()
  await paper.waitFor()
  assert.match(await paper.textContent(),/Jonas Weber/)

  // Hold the lazy PDF module while the preview loses its permission.
  let release
  const blocked=new Promise(resolve=>{release=resolve})
  const module=/\/assets\/printPdf-[^/]+\.js$/
  await phone.route(module,async route=>{await blocked;await route.continue()},{times:1})
  const requested=phone.waitForRequest(module)
  await button('PDF herunterladen').tap()
  await requested
  await grant()
  await closed()
  release()
  assert.equal(await own.count(),0)

  await grant('printCertificates')
  await other.tap()
  await paper.waitFor()
  assert.match(await paper.textContent(),/Lena Hoffmann/)
  await grant('printOwnCertificate')
  await closed()
  await own.waitFor()
  assert.equal(await other.count(),0)
  await phone.goto('/#ranglisten/demo-cup')
  await phone.locator('.rank-scope').waitFor()
  assert.equal(await button('Rangliste drucken').count(),0)
  await grant('printRankings','printSheets')
  await button('Rangliste drucken').tap()
  await paper.waitFor()
  await button('Schließen').tap()
  assert.equal(await button('Turnierwertung').count(),0)
  await phone.goto('/#turnier/demo-cup')
  await button('Turnierdetails').tap()
  await button('Turnierbogen drucken').tap()
  await preview.getByLabel('Tabellen anhängen').waitFor()
  await button('Nächste Seite').tap()
  assert.match(await paper.textContent(),/Spielerwertung/)
  await grant('printSheets')
  await preview.getByLabel('Tabellen anhängen').waitFor({state:'hidden'})
  assert.match(await preview.locator('.print-navigation').textContent(),/Seite 1 von 1/)
  assert.doesNotMatch(await paper.textContent(),/Spielerwertung/)
  await grant('printResults')
  await closed()
  assert.equal(await button('Turnieroptionen').count(),0)
  await button('Alle Spiele').tap()
  await phone.locator('.games-table .print-match').first().waitFor()
  assert.equal(await phone.locator('.games-table .print-match').count(),11)
  await phone.locator('.games-table .print-match').first().tap()
  await paper.waitFor()
  assert.match(await paper.textContent(),/Endstand/)
  assert.deepEqual(downloads,[])
  const [file]=await Promise.all([phone.waitForEvent('download'),button('PDF herunterladen').tap()])
  assert.match(file.suggestedFilename(),/^Spielergebnis-.*\.pdf$/)
  await grant()
  await closed()
  assert.equal(await phone.locator('.print-trigger').count(),0)

  // Switching off a delegated admin session retains just the profile grants.
  await grant('printSheets')
  const invite=await (await admin.post('/api/auth/admin-link',{data:{playerId}})).json()
  assert.ok((await phone.request.post('/api/auth/redeem-admin',{data:{token:invite.token}})).ok())
  await phone.setViewportSize({width:1280,height:840})
  await phone.reload()
  await button('Turnieroptionen').waitFor()
  await button('Admin-Modus ausschalten').tap()
  await button('Admin-Modus einschalten').waitFor()
  assert.equal(await button('Turnieroptionen').count(),0)
  await button('Turnierdetails').tap()
  await button('Turnierbogen drucken').tap()
  await paper.waitFor()
  assert.equal(await preview.getByLabel('Tabellen anhängen').count(),0)
  assert.deepEqual(errors,[])
})
