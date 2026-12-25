import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { createQrReader, scanDownload } from './scanDownload.mjs'

const button = (page, name) => page.getByRole('button', { name, exact:true })

test('Only the main admin can render a startup QR, switch networks and reopen a validated URL', async t => {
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
  const origins = [lan,https]
  await owner.route('**/api/network',route=>route.fulfill({json:{origins}}))
  const leaked = []
  owner.on('request',req=>{
    if (req.url().includes(adminKey) || (req.url() !== baseURL+'/api/auth/admin' && req.postData()?.includes(adminKey))) leaked.push(true)
  })
  const access = button(owner,'Admin-QR-Code')
  const image = owner.locator('img.login-qr')
  const show = button(owner,'QR-Code anzeigen')
  const input = owner.getByLabel('Geheimer Admin-Link',{exact:true})
  const open = async () => {
    await button(owner,'Einstellungen').tap()
    await access.tap()
    await show.waitFor()
    assert.ok(await image.isHidden())
  }
  await owner.goto(startup)
  await open()
  assert.equal(new URL(owner.url()).hash,'')
  assert.ok(await input.isHidden())
  await show.tap()
  await image.waitFor()
  const decoded = new URL(await scanDownload(owner,reader))
  assert.equal(decoded.origin,lan)
  assert.equal(decoded.hash,'#admin/'+adminKey)
  for (const width of [320,390,768,1280]) {
    await owner.setViewportSize({width,height:width===320 ? 568 : 844})
    assert.ok(await owner.locator('dialog').evaluate(el=>el.clientWidth>=el.scrollWidth))
    if (width===390 && process.env.ADMIN_QR_SHOTS) {
      await owner.screenshot({path:'scratch/release151/owner-qr.png',animations:'disabled'})
    }
  }
  await owner.getByLabel('Netzwerkadresse für Admin-QR-Code').selectOption(https)
  await image.waitFor()
  assert.equal(await scanDownload(owner,reader),https+decoded.pathname+decoded.hash)
  assert.deepEqual(leaked,[])
  assert.equal(await owner.evaluate(key=>JSON.stringify([localStorage,sessionStorage,document.body.innerText]).includes(key),adminKey),false)

  // Simulate the scanning phone by mapping the selected LAN host back to this isolated server.
  const phone = await browser.newPage({baseURL,viewport:{width:320,height:568}})
  phone.setDefaultTimeout(10000)
  decoded.hostname = '127.0.0.1'
  await phone.goto(decoded.href)
  await button(phone,'Einstellungen').waitFor()
  assert.equal(new URL(phone.url()).hash,'')
  assert.equal((await (await phone.request.get('/api/session')).json()).session.admin,true)
  await owner.keyboard.press('Escape')
  await image.waitFor({state:'hidden'})
  await owner.reload()
  await open()
  await input.fill(lan+'/#mitadmin/'+adminKey)
  await show.tap()
  await owner.getByRole('alert').waitFor()
  assert.ok(await image.isHidden())
  await input.fill(baseURL+'/#admin/'+'Z'.repeat(43))
  await show.tap()
  await owner.getByText('Der Admin-Schlüssel ist ungültig.').waitFor()
  assert.ok(await image.isHidden())
  origins.length = 0
  await input.fill(startup)
  await show.tap()
  await owner.getByText(/Keine Netzwerkadresse gefunden/).waitFor()
  assert.ok(await image.isHidden())
  origins.push(lan)
  const cookies = await owner.context().cookies()
  await show.tap()
  await image.waitFor()
  assert.equal(await scanDownload(owner,reader),lan+'/#admin/'+adminKey)
  assert.deepEqual(await owner.context().cookies(), cookies)
  await owner.context().clearCookies()
  await image.waitFor({state:'hidden'})
  assert.ok(await access.isHidden())
  assert.deepEqual(leaked,[])
})
