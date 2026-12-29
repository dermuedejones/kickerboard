import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('admins can assign and revoke presets or individual rights without replacing concurrent changes',async t=>{
  const root='scratch/permission-admin-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const admin=await browser.newPage({baseURL,viewport:{width:1280,height:875}})
  const player=await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  const errors=[]
  for(const page of [admin,player]) {
    page.setDefaultTimeout(15000)
    page.on('pageerror',err=>errors.push(err.message))
  }
  const api=admin.request
  const post=async(path,data)=>{
    const res=await api.post('/api/auth/'+path,{data})
    assert.ok(res.ok(),await res.text())
    return res.json()
  }
  const playerId='demo-sarah'
  await post('admin',{key:adminKey})
  const {token}=await post('link',{playerId})
  assert.ok((await player.request.post('/api/auth/redeem',{data:{token}})).ok())
  const read=async client=>(await (await client.request.get('/api/session')).json()).session
  const btn=(name,page=admin)=>page.getByRole('button',{name,exact:true})
  const dialog=admin.getByRole('dialog',{name:'Spielerrechte'})
  const select=admin.getByLabel('Rechtevorlage')
  const save=btn('Rechte speichern')
  const shot=async label=>{
    assert.ok(await admin.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    if (process.env.RIGHTS_SHOTS) await admin.screenshot({path:'scratch/release180/'+label+'.png'})
  }
  await Promise.all([player.goto('/#spieler'),admin.goto('/#spieler')])
  await player.locator('.player-card').first().waitFor()
  assert.equal(await btn('Rechte verwalten',player).count(),0)
  await btn('Rechte verwalten').click()
  await admin.getByLabel('Profil suchen').fill('klein')
  assert.equal(await admin.locator('.rights-row').count(),1)
  await btn('Rechte für Sarah Klein').click()
  assert.equal(await select.inputValue(),'Standard')
  assert.ok(await save.isDisabled())
  await select.selectOption('Druckservice')
  assert.ok(await btn('Alle').getAttribute('aria-pressed')==='true')
  await admin.getByRole('switch',{name:'Ergebnisse eintragen'}).click()
  assert.equal(await select.inputValue(),'Individuell')
  await shot('editor')
  await save.click()
  await dialog.waitFor({state:'hidden'})
  await btn('Spielerzertifikat für Jonas Weber',player).waitFor()
  const expected=['printCertificates','printResults','printRankings','printSheets','scoreGames']
  const profile=await read(player)
  assert.equal(profile.admin,false)
  assert.deepEqual(profile.permissions,expected)
  assert.equal(profile.permissionGrants,undefined)
  await btn('Rechte verwalten').click()
  await btn('Mit Zusatzrechten (1)').click()
  assert.equal(await admin.locator('.rights-row').count(),1)
  await btn('Rechte für Sarah Klein').click()
  await select.selectOption('Turnierhilfe')
  await post('permissions',{playerId,permissions:['printOwnCertificate'],previous:expected})
  await dialog.locator('[role="alert"]').waitFor()
  assert.ok(await select.isDisabled())
  assert.ok(await save.isDisabled())
  await btn('Neu laden').click()
  assert.equal(await select.inputValue(),'Eigenes Zertifikat')
  await btn('Abbrechen').click()
  await admin.setViewportSize({width:320,height:680})
  await admin.locator('.player-tile').filter({hasText:'Sarah Klein'}).click()
  await admin.locator('.rights-link').click()
  assert.equal(await select.inputValue(),'Eigenes Zertifikat')
  await select.selectOption('Alle Zusatzrechte')
  assert.equal(await dialog.getByRole('switch',{checked:true}).count(),6)
  await btn('Eigenes').click()
  assert.equal(await select.inputValue(),'Individuell')
  await shot('mobile')
  await btn('Abbrechen').click()
  assert.deepEqual((await read(player)).permissions,['printOwnCertificate'])
  await admin.setViewportSize({width:390,height:844})
  await admin.evaluate(()=>{document.documentElement.dataset.theme='dark'})
  await btn('Rechte verwalten').click()
  await shot('directory')
  await btn('Rechte für Sarah Klein').click()
  await select.selectOption('Turnierhilfe')
  await shot('dark')
  await select.selectOption('Standard')
  await save.click()
  await dialog.waitFor({state:'hidden'})
  await btn('Spielerzertifikat für Sarah Klein',player).waitFor({state:'hidden'})
  assert.equal((await read(player)).permissions,undefined)
  assert.equal((await read(admin)).permissionGrants,undefined)
  assert.deepEqual(errors,[])
})
