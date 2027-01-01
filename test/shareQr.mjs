import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { createQrReader, scanDownload } from './scanDownload.mjs'

test('VPN players can share the game without admin endpoints or credentials', async t => {
  const root = 'scratch/share-qr-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:true,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const loopback = '127.0.0.1:'+server.address().port
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM || '/usr/bin/chromium',
    args:['--no-proxy-server','--host-resolver-rules=MAP table.home.arpa '+loopback+', MAP * ~NOTFOUND'],
  })
  t.after(()=>browser.close())
  const reader = await createQrReader(browser)
  const page = await browser.newPage({viewport:{width:320,height:640},isMobile:true,hasTouch:true})
  page.setDefaultTimeout(15000)
  const lan = 'http://kickerboard.local', dns = 'http://table.home.arpa', ip = 'http://10.77.0.1:18080'
  const tap = name=>page.getByRole('button',{name,exact:true}).tap()
  const picker = page.getByLabel('Netzwerkadresse für Spiellink')
  const field = page.getByLabel('Spiellink',{exact:true})
  const restricted = []
  page.on('request',req=>{
    if (/\/api\/(network|auth\/)/.test(req.url())) restricted.push(req.url())
  })
  let available = true
  await page.route('**/api/share-addresses',route=>available ? route.fulfill({json:{lan,dns,ip}}) : route.abort())
  await page.goto(dns+'/?key=private#spieler')
  async function open() {
    await tap('Weitere Optionen')
    await tap('Spiel teilen')
    await picker.waitFor()
    assert.equal(await picker.inputValue(),'')
    assert.equal(await field.inputValue(),dns+'/#spieler')
  }
  await open()
  assert.equal(await picker.locator('option').count(),4)
  for (const address of [lan,ip,dns]) {
    await picker.selectOption(address)
    await page.locator('img.login-qr').waitFor()
    assert.equal(await field.inputValue(),address+'/#spieler')
    assert.equal(await scanDownload(page,reader),address+'/#spieler')
    assert.ok(await page.getByRole('dialog').evaluate(el=>el.scrollWidth <= el.clientWidth))
  }
  await tap('Schließen')
  available = false
  await tap('Weitere Optionen')
  await tap('Spiel teilen')
  await page.locator('img.login-qr').waitFor()
  assert.ok(await picker.isHidden())
  assert.equal(await field.inputValue(),dns+'/#spieler')
  assert.equal(await scanDownload(page,reader),dns+'/#spieler')
  assert.doesNotMatch(await page.getByRole('dialog').textContent(),/WireGuard|10\.77\.0\.1:18080/)
  assert.deepEqual(restricted,[])
  await tap('Schließen')

  // Owner handoff from the VPN must use the external LAN address, never
  // graft the WireGuard or private backend port onto the LAN host.
  await page.route('**/api/network',route=>route.fulfill({json:{
    origins:[lan+':3001'],preferredOrigin:lan+':3001',vpn:{lan,dns,ip},
  }}))
  await page.goto(dns+'/#admin/'+adminKey).catch(()=>assert.fail('Owner login failed'))
  await tap('Einstellungen')
  await tap('Admin-QR-Code')
  const ownerPicker = page.getByLabel('Netzwerkadresse für Admin-QR-Code')
  await ownerPicker.waitFor()
  assert.deepEqual(await ownerPicker.locator('option').evaluateAll(items=>items.map(o=>o.value)),[dns,lan,ip])
  await ownerPicker.selectOption(lan)
  const qr = new URL(await scanDownload(page,reader))
  assert.equal(qr.origin,lan)
  assert.ok(qr.hash.startsWith('#adminqr/') && !qr.hash.includes(adminKey))

  await t.test('A standalone owner keeps the preferred home.arpa origin without a WireGuard destination', async () => {
    await tap('Schließen')
    await page.route('**/api/network',route=>route.fulfill({json:{
      origins:[dns],preferredOrigin:dns,vpn:{lan:null,dns:null,ip:null},
    }}))
    await tap('Einstellungen')
    await tap('Admin-QR-Code')
    await ownerPicker.waitFor()
    assert.deepEqual(await ownerPicker.locator('option').evaluateAll(items=>items.map(o=>o.value)),[dns])
    assert.doesNotMatch(await page.getByRole('dialog').textContent(),/WireGuard|10\.77\.0\.1:18080/)
    const standalone = new URL(await scanDownload(page,reader))
    assert.equal(standalone.origin,dns)
    assert.ok(standalone.hash===qr.hash)
  })
})
