import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { createQrReader, scanDownload } from './scanDownload.mjs'

test('Owner can save a hostname, share it by admin QR and restore automatic addressing', async t => {
  const root = 'scratch/network-settings-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = randomBytes(32).toString('base64url')
  const server = createServer({database:':memory:',root,adminKey,demo:false,httpHostname:'table.local',
    updateFetch:async()=>new Response('',{status:404})})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())

  // Reach the same ephemeral loopback port through both port-80 hostnames.
  const loopback = '127.0.0.1:'+server.address().port
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM || '/usr/bin/chromium',
    args:['--no-proxy-server',`--host-resolver-rules=MAP table.test ${loopback}, MAP kickerboard.local ${loopback}, MAP * ~NOTFOUND`],
  })
  t.after(()=>browser.close())
  const reader = await createQrReader(browser)
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  page.setDefaultTimeout(10000)
  const tap = name=>page.getByRole('button',{name,exact:true}).tap()
  const input = page.getByLabel('Haupt-Hostname',{exact:true})
  const preview = page.getByLabel('Vorschau der Hauptadresse')
  const open = async()=>{
    await tap('Einstellungen')
    await tap('Hauptadresse')
    await input.waitFor()
  }
  await page.goto('http://table.test/#admin/'+adminKey).catch(()=>assert.fail('Owner login failed'))
  await open()
  assert.equal(await preview.textContent(),'http://table.local')
  await tap('kickerboard.local')
  assert.equal(await preview.textContent(),'http://kickerboard.local')
  await tap('Speichern')
  await page.getByText('Hauptadresse gespeichert').waitFor()
  await tap('Einstellungen')
  await tap('Admin-QR-Code')
  await page.locator('img.login-qr').waitFor()
  const decoded = await scanDownload(page,reader)
  const shared = new URL(decoded)
  assert.equal(shared.origin,'http://kickerboard.local')
  assert.ok(shared.hash.startsWith('#adminqr/') && !shared.hash.includes(adminKey))
  const picker = page.getByLabel('Netzwerkadresse für Admin-QR-Code')
  assert.equal(await picker.inputValue(),shared.origin)
  await picker.selectOption('http://table.test')
  await page.locator('img.login-qr').waitFor()
  assert.ok(await scanDownload(page,reader)==='http://table.test/'+shared.hash)

  // On the main address itself, the picker must still offer the other hostname.
  await page.goto(decoded).catch(()=>assert.fail('QR login on the main hostname failed'))
  await tap('Einstellungen')
  await tap('Admin-QR-Code')
  await page.locator('img.login-qr').waitFor()
  await picker.waitFor({state:'visible'})
  assert.equal(await picker.inputValue(),shared.origin)
  await picker.selectOption('http://table.local')
  await page.locator('img.login-qr').waitFor()
  assert.ok(await scanDownload(page,reader)==='http://table.local/'+shared.hash)

  await page.reload()
  await open()
  assert.equal(await input.inputValue(),'kickerboard.local')
  await tap('Automatisch')
  assert.equal(await preview.textContent(),'http://table.local')
  await tap('Speichern')
  await page.getByText('Hauptadresse gespeichert').waitFor()
  await open()
  assert.equal(await input.inputValue(),'')

  await tap('Schließen')
  await page.route('**/api/network/settings',async route=>{
    const response = await route.fetch({url:'http://'+loopback+'/api/network/settings'})
    const settings = await response.json()
    await route.fulfill({response,json:{...settings,sharedOrigin:'http://kickerboard.home.arpa'}})
  })
  await open()
  await page.getByText('Automatisch · LAN + VPN',{exact:true}).waitFor()
  await page.getByText('http://kickerboard.home.arpa',{exact:true}).waitFor()
  await page.getByText('Vorschau · Heimnetz',{exact:true}).waitFor()
  assert.ok(await page.getByRole('dialog').evaluate(el=>el.scrollWidth <= el.clientWidth))
})
