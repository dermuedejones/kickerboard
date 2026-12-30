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

  // Reach an ephemeral loopback port through an ordinary port-80 hostname.
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM || '/usr/bin/chromium',
    args:['--no-proxy-server','--host-resolver-rules=MAP table.test 127.0.0.1:'+server.address().port+', MAP * ~NOTFOUND'],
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
  await tap('QR-Code anzeigen')
  await page.locator('img.login-qr').waitFor()
  const decoded = await scanDownload(page,reader)
  assert.ok(decoded === 'http://kickerboard.local/#admin/'+adminKey, 'The QR must match the preview and startup credentials')

  await page.reload()
  await open()
  assert.equal(await input.inputValue(),'kickerboard.local')
  await tap('Automatisch')
  assert.equal(await preview.textContent(),'http://table.local')
  await tap('Speichern')
  await page.getByText('Hauptadresse gespeichert').waitFor()
  await open()
  assert.equal(await input.inputValue(),'')
})
