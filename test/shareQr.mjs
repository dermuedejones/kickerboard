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
  const server = createServer({database:':memory:',demo:true,root})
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
  await open()
  await picker.selectOption(ip)
  assert.equal(await field.inputValue(),ip+'/#spieler')
  assert.deepEqual(restricted,[])
})
