import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { createQrReader } from './scanDownload.mjs'

const button = (scope,name) => scope.getByRole('button',{name,exact:true})
const username = 'Tischkicker_Turnier_Bot'
const digits = '031724'

// Decode actual on-screen pixels, including any scaling or theme effects.
async function scan(img,reader) {
  await img.evaluate(el=>el.decode())
  const png = await img.screenshot({animations:'disabled'})
  return reader.evaluate(async data=>{
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    const {data:pixels,width,height} = ctx.getImageData(0,0,canvas.width,canvas.height)
    return window.jsQR(pixels,width,height)?.data
  },png.toString('base64'))
}

// Simulate /start in a separate chat only after checking what the browser
// displays. No click follows a Telegram link and the test never needs a key.
async function mockBot(page,baseURL,errors,personal=false) {
  const status = {configured:true,enabled:true,online:true,username,...(!personal && {links:[]})}
  const bot = {sent:[],active:null}
  page.setDefaultTimeout(14000)
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== baseURL) {
      errors.push(url.origin)
      return route.abort()
    }
    if (url.pathname==='/api/telegram' && req.method()==='GET') return route.fulfill({json:status})
    if (!url.pathname.startsWith('/api/telegram')) return route.continue()
    if (url.pathname!=='/api/telegram/qr' || req.method()!=='POST' || url.search) {
      errors.push(req.method()+' '+url.pathname)
      return route.fulfill({status:400,json:{error:'Unerwartete Anfrage.'}})
    }
    const data = req.postDataJSON()
    bot.sent.push(data)
    if (data.action==='create') {
      const {kind,tournamentId} = data
      const id = crypto.randomUUID()
      const key = kind==='group' ? 'startgroup' : 'start'
      const url = 'https://t.me/'+username+'?'+key+'=kb_'+crypto.randomUUID().replaceAll('-','')
      const expiresAt = Date.now()+300000
      bot.active = {id,kind,tournamentId,url,expiresAt}
      return route.fulfill({json:{id,url,expiresAt}})
    }
    const current = bot.active
    if (!current || data.id!==current.id || current.expired) {
      return route.fulfill({status:410,json:{error:'QR-Code abgelaufen.'}})
    }
    const {kind,name,expiresAt,tournamentId} = current
    if (data.action==='check') {
      return route.fulfill({json:{expiresAt,...(name && {name,digits})}})
    }
    if (data.action==='confirm' && name) {
      const notify = !!data.notify
      if (personal) status.personal = {name,notify}
      else status.links.push({id:kind,kind,name,tournamentId,notify})
    } else if (data.action!=='cancel') errors.push(data.action)
    bot.active = null
    return route.fulfill({json:status})
  })
  return bot
}

test('Telegram QR codes bind only the approved chat, with scannable group and personal links',async t=>{
  const root = 'scratch/release191/telegram-qr-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const errors = []
  const server = createServer({database:':memory:',demo:true,adminKey,root,
    updateFetch:async()=>new Response(null,{status:404}),
    telegramFetch:async()=>{errors.push('Unexpected Telegram request');return new Response(null,{status:403})}})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const reader = await createQrReader(browser)
  const owner = await browser.newPage({baseURL,viewport:{width:1280,height:1024}})
  const player = await browser.newPage({baseURL,viewport:{width:320,height:680},isMobile:true,hasTouch:true})
  const adminBot = await mockBot(owner,baseURL,errors)
  const userBot = await mockBot(player,baseURL,errors,true)
  assert.ok((await owner.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const {token} = await (await owner.request.post('/api/auth/link',{data:{playerId:'demo-sarah'}})).json()
  assert.ok((await player.request.post('/api/auth/redeem',{data:{token}})).ok())

  const shot = async (dialog,key)=>{
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && document.documentElement.scrollWidth<=innerWidth))
    if (process.env.TELEGRAM_SHOTS) {
      await dialog.locator('.tg-qr').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await dialog.page().screenshot({path:'scratch/release191/'+key+'.png',animations:'disabled'})
    }
  }
  const img = dialog=>dialog.getByRole('img',{name:'Telegram-QR-Code'})
  const qrButton = dialog=>button(dialog,'QR-Code erstellen')
  const approve = dialog=>button(dialog,'Verbindung bestätigen')
  const lastAction = bot=>bot.sent.findLast(item=>item.action!=='check')
  async function create(dialog,bot,kind,renew=false) {
    const previous = bot.active?.url
    await (renew ? button(dialog,'Neuen QR-Code erstellen') : qrButton(dialog)).click()
    await img(dialog).waitFor()
    const {id,url} = bot.active
    assert.notEqual(url,previous)
    assert.deepEqual(lastAction(bot),{action:'create',kind,...(kind==='group' && {tournamentId:'demo-cup'})})
    const link = dialog.getByRole('link',{name:'In Telegram öffnen'})
    assert.equal(await link.getAttribute('href'),url)
    assert.equal(await scan(img(dialog),reader),url)
    assert.ok(await approve(dialog).isHidden())
    await shot(dialog,'telegram-qr-'+kind)
    return id
  }
  async function claim(dialog,bot,name) {
    bot.active.name = name
    await dialog.getByText(name,{exact:true}).waitFor()
    await dialog.getByText(digits,{exact:true}).waitFor()
    await approve(dialog).waitFor()
    assert.equal(lastAction(bot).action,'create')
    assert.deepEqual(bot.sent.at(-1),{action:'check',id:bot.active.id})
    await shot(dialog,'telegram-approval-'+bot.active.kind)
  }
  async function confirm(dialog,bot,notify) {
    const {name,id} = bot.active
    await approve(dialog).click()
    await dialog.getByRole('group',{name,exact:true}).waitFor()
    assert.deepEqual(lastAction(bot),{action:'confirm',id,...(notify!==undefined && {notify})})
    assert.ok(await img(dialog).isHidden())
    assert.ok(await approve(dialog).isHidden())
  }

  await owner.goto('/#turniere')
  await button(owner,'Einstellungen').click()
  await button(owner,'Telegram-Bot').click()
  const editor = owner.getByRole('dialog',{name:'Telegram-Bot'})
  await qrButton(editor).waitFor()
  assert.ok(await qrButton(editor).isDisabled())
  await editor.getByLabel('Turnier für die Gruppe').selectOption('demo-cup')
  // Switching roles must revoke a pending link even before a Telegram claim.
  const abandoned = await create(editor,adminBot,'group')
  const revoked = owner.waitForResponse(r=>r.url().endsWith('/api/telegram/qr') &&
    r.request().postDataJSON().action==='cancel')
  await button(editor,'Admin').click()
  assert.ok((await revoked).ok())
  assert.deepEqual(lastAction(adminBot),{action:'cancel',id:abandoned})
  await button(editor,'Gruppe').click()
  await editor.getByLabel('Turnier für die Gruppe').selectOption('demo-cup')
  const notifyGroup = editor.getByLabel('Spielaufrufe und Ergebnisse senden')
  assert.ok(!await notifyGroup.isChecked())
  await notifyGroup.check()
  await create(editor,adminBot,'group')
  await claim(editor,adminBot,'Freitagsrunde')
  await confirm(editor,adminBot,true)

  await button(editor,'Chat verbinden').click()
  await button(editor,'Admin').click()
  const rejected = await create(editor,adminBot,'admin')
  await claim(editor,adminBot,'Falscher Chat')
  await button(editor,'QR-Code abbrechen').click()
  await qrButton(editor).waitFor()
  assert.deepEqual(lastAction(adminBot),{action:'cancel',id:rejected})
  assert.ok(await editor.getByText('Falscher Chat',{exact:true}).isHidden())
  assert.ok(await editor.getByLabel('Verbindungscode').isVisible())
  assert.notEqual(await create(editor,adminBot,'admin'),rejected)
  await claim(editor,adminBot,'Laura')
  await confirm(editor,adminBot)

  await player.goto('/#spieler')
  await player.evaluate(()=>{ document.documentElement.dataset.theme='dark' })
  await player.locator('.player-tile').filter({hasText:'Sarah Klein'}).tap()
  const profile = player.getByRole('dialog',{name:'Mein Profil'})
  const nickname = profile.getByLabel('Spitzname (optional)')
  await nickname.fill('Entwurf')
  await profile.locator('.tg-profile>summary').tap()
  const old = await create(profile,userBot,'player')
  userBot.active.expired = true
  await profile.getByText('QR-Code abgelaufen.',{exact:true}).waitFor()
  assert.ok(await img(profile).isHidden())
  assert.ok(await approve(profile).isHidden())
  assert.notEqual(await create(profile,userBot,'player',true),old)
  await claim(profile,userBot,'Sarah')
  await confirm(profile,userBot,false)
  assert.equal(await nickname.inputValue(),'Entwurf')
  assert.equal(await profile.getByLabel('Benachrichtigen, wenn ich dran bin').isChecked(),false)
  assert.deepEqual(errors,[])
})
