import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { localHttps } from '../src/localHttps.ts'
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
  // Test both protocols on the same origin name. Pin the temporary TLS
  // proxy's public key in this browser without modifying trusted roots.
  const dir = await mkdtemp('scratch/share-qr-tls-')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const tls = localHttps({args:[],env:{HTTPS_HOST:'table.home.arpa'},dir,addresses:[]})
  const key = new X509Certificate(tls.cert).publicKey.export({type:'spki',format:'der'})
  const pin = createHash('sha256').update(key).digest('base64')
  const proxy = httpsServer({key:tls.key,cert:tls.cert},(req,res)=>{
    const headers = {...req.headers,host:'127.0.0.1','x-forwarded-host':'table.home.arpa','x-forwarded-proto':'https'}
    req.pipe(request({host:'127.0.0.1',port:server.address().port,method:req.method,path:req.url,headers},upstream=>{
      res.writeHead(upstream.statusCode,upstream.headers)
      upstream.pipe(res)
    }))
  })
  proxy.listen(0,'127.0.0.1')
  await once(proxy,'listening')
  t.after(()=>proxy.close())
  const secure = '127.0.0.1:'+proxy.address().port
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM || '/usr/bin/chromium',
    args:['--no-proxy-server','--ignore-certificate-errors-spki-list='+pin,
      '--host-resolver-rules=MAP table.home.arpa:443 '+secure+', MAP table.home.arpa '+loopback+', MAP table.local '+loopback+', MAP * ~NOTFOUND'],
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

  // Even when opened with the direct local port, Pi2help's verified shared
  // name must appear at port 80. Preserve the route but no query or token.
  const https = 'https://table.home.arpa'
  await page.route('**/api/share-addresses',route=>route.fulfill({json:{lan,dns,ip,shared:dns,https}}))
  await page.goto('http://table.local:3001/?key=private#spieler')
  await open()
  assert.equal(await picker.locator('option').count(),5)
  assert.ok((await picker.locator('option').allTextContents()).some(text=>text.includes('LAN + VPN')))
  assert.equal(await scanDownload(page,reader),dns+'/#spieler')
  await picker.selectOption(https)
  assert.equal(await scanDownload(page,reader),https+'/#spieler')
  await picker.selectOption(ip)
  assert.equal(await field.inputValue(),ip+'/#spieler')
  await picker.selectOption(dns)
  assert.equal(await scanDownload(page,reader),dns+'/#spieler')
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

  await t.test('One hostname serves both networks for the same owner QR', async () => {
    await tap('Schließen')
    await page.route('**/api/network',route=>route.fulfill({json:{
      origins:[lan+':3001'],preferredOrigin:lan+':3001',vpn:{lan,dns,ip,shared:dns,https},
    }}))
    await tap('Einstellungen')
    await tap('Admin-QR-Code')
    await ownerPicker.waitFor()
    assert.deepEqual(await ownerPicker.locator('option').evaluateAll(items=>items.map(o=>o.value)),[dns,https,lan,ip])
    assert.match(await ownerPicker.locator('option').first().textContent(),/LAN \+ VPN/)
    const shared = new URL(await scanDownload(page,reader))
    assert.equal(shared.origin,dns)
    assert.ok(shared.hash===qr.hash)
    await ownerPicker.selectOption(https)
    const secure = new URL(await scanDownload(page,reader))
    assert.equal(secure.origin,https)
    assert.ok(secure.hash===qr.hash)
    await page.getByText('Das Zielgerät muss dem HTTPS-Zertifikat des Pi vertrauen.',{exact:false}).waitFor()
    assert.ok(await page.getByRole('dialog').evaluate(el=>el.scrollWidth <= el.clientWidth))
  })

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

  await t.test('An HTTPS owner stays on HTTPS by default and can explicitly share HTTP', async ()=>{
    await page.route('**/api/network',route=>route.fulfill({json:{
      origins:[lan+':3001'],preferredOrigin:lan+':3001',vpn:{lan,dns,ip,shared:dns,https},
    }}))
    await page.goto(https+'/#admin/'+adminKey).catch(()=>assert.fail('Owner login through the secure proxy failed'))
    await tap('Einstellungen')
    await tap('Admin-QR-Code')
    await ownerPicker.waitFor()
    assert.deepEqual(await ownerPicker.locator('option').evaluateAll(items=>items.map(o=>o.value)),[https,dns,ip])
    assert.equal(await ownerPicker.inputValue(),https)
    assert.equal(new URL(await scanDownload(page,reader)).origin,https)
    await ownerPicker.selectOption(dns)
    assert.equal(new URL(await scanDownload(page,reader)).origin,dns)
    const cookies = await page.context().cookies(https)
    assert.ok(cookies.some(c=>c.name === '__Host-kicker_session' && c.secure && c.httpOnly))
    assert.ok(cookies.some(c=>c.name === 'kicker_session' && !c.secure && c.httpOnly))
    await page.reload()
    await tap('Weitere Optionen')
    await tap('Spiel teilen')
    await picker.waitFor()
    assert.equal(await field.inputValue(),https+'/')
  })
})
