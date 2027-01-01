import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { createQrReader, scanDownload } from './scanDownload.mjs'

const button = (page, name) => page.getByRole('button', { name, exact:true })

test('Main admin QR opens without a pasted key, supports repeated scans and revokes across addresses', async t => {
  const root = 'scratch/admin-qr-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = randomBytes(32).toString('base64url')
  const server = createServer({ database:':memory:', demo:true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const startup = baseURL+'/#admin/'+adminKey
  const lan = baseURL.replace('127.0.0.1','192.168.10.24')
  const https = 'https://kickerboard.example:3443'
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(() => browser.close())
  const reader = await createQrReader(browser)
  const owner = await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  owner.setDefaultTimeout(10000)
  const origins = ['http://10.77.0.1:18080','http://kickerboard.home.arpa',lan,https]
  let vpn = {dns:'http://table.home.arpa',ip:'http://10.77.0.1:18080'}
  await owner.route('**/api/network',route=>{
    assert.equal(route.request().headers()['x-kickerboard-admin-qr'],'1')
    return route.fulfill({json:{origins,preferredOrigin:origins[0],vpn}})
  })
  const leaked = []
  owner.on('request',req=>{
    if (req.url().endsWith('/api/share-addresses')) leaked.push(true)
    if (req.url().includes(adminKey) || (req.url() !== baseURL+'/api/auth/admin' && req.postData()?.includes(adminKey))) leaked.push(true)
  })
  const access = button(owner,'Admin-QR-Code')
  const image = owner.locator('img.login-qr')
  const picker = owner.getByLabel('Netzwerkadresse für Admin-QR-Code')
  const open = async () => {
    await button(owner,'Einstellungen').tap()
    await access.tap()
    await image.waitFor()
    assert.equal(await owner.getByLabel('Geheimer Admin-Link').count(),0)
    assert.ok(await picker.isVisible())
  }
  await owner.goto(startup)
  await open()
  assert.equal(new URL(owner.url()).hash,'')
  const decoded = new URL(await scanDownload(owner,reader))
  assert.equal(decoded.origin,lan)
  assert.ok(/^#adminqr\/[A-Za-z0-9_-]+$/.test(decoded.hash) && !decoded.hash.includes(adminKey))
  for (const width of [320,390,768,1280]) {
    await owner.setViewportSize({width,height:width===320 ? 568 : 844})
    assert.ok(await owner.locator('dialog').evaluate(el=>el.clientWidth>=el.scrollWidth))
  }
  assert.equal(await picker.locator('option').count(),4)
  for (const address of [vpn.ip,vpn.dns]) {
    await picker.selectOption(address)
    await image.waitFor()
    await owner.getByText(/vertrauten WireGuard-Tunnel/).waitFor()
    assert.ok(await scanDownload(owner,reader)===address+decoded.pathname+decoded.hash)
    assert.ok(await owner.locator('dialog').evaluate(el=>el.clientWidth>=el.scrollWidth))
  }
  await picker.selectOption(https)
  await image.waitFor()
  assert.ok(await scanDownload(owner,reader)===https+decoded.pathname+decoded.hash)
  const privateData = [adminKey,decoded.hash.split('/')[1]]
  assert.equal(await owner.evaluate(secrets=>secrets.some(value=>
    JSON.stringify([localStorage,sessionStorage,document.body.innerText]).includes(value)),privateData),false)
  assert.deepEqual(leaked,[])

  // A refresh retains the authenticated owner session without the original key.
  // Leave the dropdown visible even if there is just one possible address.
  await owner.reload()
  vpn = undefined
  origins.pop()
  await open()
  assert.equal(await picker.locator('option').count(),1)
  assert.ok(await scanDownload(owner,reader)===decoded.href)
  decoded.hostname = '127.0.0.1'
  async function scan() {
    const phone = await browser.newPage({baseURL,viewport:{width:320,height:568}})
    phone.setDefaultTimeout(10000)
    await phone.goto(decoded.href).catch(()=>assert.fail('Unable to open scanned URL'))
    await button(phone,'Einstellungen').waitFor()
    assert.equal(new URL(phone.url()).hash,'')
    return phone
  }
  const signedIn = async page=>(await (await page.request.get('/api/session')).json()).session.admin
  const phones = [await scan(),await scan()]
  for (const phone of phones) assert.ok(await signedIn(phone))
  await button(owner,'QR-Code widerrufen').click()
  await button(owner,'Abbrechen').click()
  await image.waitFor()
  assert.ok(await signedIn(phones[0]))
  await button(owner,'QR-Code widerrufen').click()
  await button(owner,'Jetzt widerrufen').click()
  await button(owner,'Neuen QR-Code erstellen').waitFor()
  assert.ok(await signedIn(owner))
  for (const phone of phones) assert.equal(await signedIn(phone),false)
  const blocked = await phones[0].request.post('/api/auth/redeem-owner-qr',{data:{token:privateData[1]}})
  assert.equal(blocked.status(),410)
  await button(owner,'Neuen QR-Code erstellen').click()
  await image.waitFor()
  const fresh = new URL(await scanDownload(owner,reader))
  assert.ok(fresh.hash!==decoded.hash && !fresh.hash.includes(adminKey))
  await owner.context().clearCookies()
  await image.waitFor({state:'hidden'})
  assert.ok(await access.isHidden())
  assert.deepEqual(leaked,[])
})
