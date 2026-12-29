import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

// Stub the Telegram status endpoint, without contacting any Telegram service.
test('Telegram pairing, updates and revocation work without submitting the open profile editor',async t=>{
  const root='scratch/telegram-ui-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:true,root,adminKey,updateFetch:async()=>new Response('',{status:404})})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const owner=await browser.newPage({baseURL,viewport:{width:1280,height:875}})
  const player=await browser.newPage({baseURL,viewport:{width:320,height:680},isMobile:true,hasTouch:true})
  const errors=[], sent=[]
  let enabled=false, linked=false, notify=false, links=[]
  const username='Tischkicker_Turnier_Bot'
  for(const page of [owner,player]) {
    page.setDefaultTimeout(14000)
    page.on('pageerror',err=>errors.push(err.message))
    await page.route('**/api/telegram',async route=>{
      const req=route.request()
      const data=req.method()==='POST'?req.postDataJSON():undefined
      if (data) sent.push(data)
      if (data?.action==='enable') enabled=true
      if (data?.action==='disable') enabled=false
      if (data?.action==='pair') {
        if (data.code==='BADCODE123') return route.fulfill({status:400,json:{error:'Code ungültig oder abgelaufen.'}})
        if (data.kind==='player') {linked=true;notify=data.notify}
        else links.push({id:data.kind,name:data.kind==='group'?'Freitagsrunde':'Laura',...data})
      }
      if (data?.action==='notify') {
        if (page===player) notify=data.notify
        else links.find(link=>link.id===data.id).notify=data.notify
      }
      if (data?.action==='unlink') {
        if (page===player) linked=false
        else links=links.filter(link=>link.id!==data.id)
      }
      const result={configured:true,enabled,online:enabled,username}
      if (page===owner) result.links=links
      if (page===player && linked) result.personal={name:'Sarah',notify}
      await route.fulfill({json:result})
    })
  }
  const button=(page,name)=>page.getByRole('button',{name,exact:true})
  const shot=async(page,key)=>{
    assert.ok(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    if (process.env.TELEGRAM_SHOTS) await page.screenshot({path:process.env.TELEGRAM_SHOTS+'/'+key+'.png',animations:'disabled'})
  }
  assert.ok((await owner.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const {token}=await (await owner.request.post('/api/auth/link',{data:{playerId:'demo-sarah'}})).json()
  assert.ok((await player.request.post('/api/auth/redeem',{data:{token}})).ok())
  await owner.goto('/#turniere')
  await button(owner,'Einstellungen').click()
  await button(owner,'Telegram-Bot').click()
  const editor=owner.getByRole('dialog',{name:'Telegram-Bot'})
  await button(editor,'Verbindung prüfen').click()
  await editor.getByText('Verbindung geprüft.').waitFor()
  await button(editor,'Bot aktivieren').click()
  await editor.getByLabel('Turnier für die Gruppe').selectOption('demo-cup')
  assert.ok(await button(editor,'Gruppe verbinden').isDisabled())
  assert.equal(await editor.getByRole('link').getAttribute('href'),'https://t.me/'+username+'?startgroup=true')
  await shot(owner,'telegram-group')
  await editor.getByLabel('Verbindungscode').fill('badcode123')
  await button(editor,'Gruppe verbinden').click()
  await editor.getByRole('alert').filter({hasText:/abgelaufen/}).waitFor()
  await editor.getByLabel('Verbindungscode').fill('abcde-fghij')
  await editor.getByLabel('Spielaufrufe und Ergebnisse senden').check()
  await button(editor,'Gruppe verbinden').click()
  await editor.getByText('Freitagsrunde').waitFor()
  assert.deepEqual(sent.at(-1),{action:'pair',kind:'group',code:'ABCDEFGHIJ',notify:true,tournamentId:'demo-cup'})
  await button(editor,'Chat verbinden').click()
  await button(editor,'Admin').click()
  await editor.getByLabel('Verbindungscode').fill('ABCDE12345')
  await button(editor,'Admin verbinden').click()
  await editor.getByText('Laura').waitFor()
  assert.deepEqual(sent.at(-1),{action:'pair',kind:'admin',code:'ABCDE12345'})
  await owner.setViewportSize({width:320,height:680})
  await owner.evaluate(()=>{document.documentElement.dataset.theme='dark'})
  await shot(owner,'telegram-admin')
  const group=editor.getByRole('group',{name:'Freitagsrunde'})
  await group.getByLabel('Spielaufrufe und Ergebnisse senden').click()
  await editor.getByText('Benachrichtigungen gespeichert.').waitFor()
  assert.equal(await group.getByLabel('Spielaufrufe und Ergebnisse senden').isChecked(),false)
  assert.deepEqual(sent.at(-1),{action:'notify',id:'group',notify:false})
  await button(group,'Trennen').click()
  await button(group,'Verbindung trennen').click()
  await group.waitFor({state:'hidden'})

  await player.goto('/#spieler')
  await player.locator('.player-tile').filter({hasText:'Sarah Klein'}).tap()
  const profile=player.getByRole('dialog',{name:'Mein Profil'})
  const nickname=profile.getByLabel('Spitzname (optional)')
  await nickname.fill('Entwurf')
  await profile.locator('.tg-profile>summary').tap()
  await profile.getByLabel('Verbindungscode').fill('12345abcde')
  await shot(player,'telegram-profile')
  await profile.getByLabel('Verbindungscode').press('Enter')
  await profile.getByText('Profil verbunden.').waitFor()
  assert.deepEqual(sent.at(-1),{action:'pair',kind:'player',code:'12345ABCDE',notify:false})
  assert.equal(await nickname.inputValue(),'Entwurf')
  await profile.getByLabel('Benachrichtigen, wenn ich dran bin').tap()
  await profile.getByText('Benachrichtigungen gespeichert.').waitFor()
  assert.equal(await profile.getByLabel('Benachrichtigen, wenn ich dran bin').isChecked(),true)
  assert.deepEqual(sent.at(-1),{action:'notify',notify:true})
  await shot(player,'telegram-connected')
  await button(profile,'Trennen').tap()
  await button(profile,'Verbindung trennen').tap()
  await profile.getByText('Verbindung getrennt.').waitFor()
  assert.deepEqual(sent.at(-1),{action:'unlink'})
  assert.equal(await nickname.inputValue(),'Entwurf')
  await button(editor,'Bot deaktivieren').click()
  await button(editor,'Endgültig deaktivieren').click()
  await button(editor,'Bot aktivieren').waitFor()
  assert.equal(enabled,false)
  assert.deepEqual(errors,[])
})
