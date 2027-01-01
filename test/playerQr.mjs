import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'
import { createQrReader, scanDownload } from './scanDownload.mjs'

const button = (page, name) => page.getByRole('button', { name, exact:true })
const mobile = { isMobile:true, hasTouch:true, viewport:{ width:390, height:844 } }
const nickname = 'Feldhase'

test('Personal player QR codes can be saved, scanned again, replaced and revoked', async t => {
  const root = 'scratch/player-qr-dist'
  await build({ build:{ outDir:root }, logLevel:'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database:':memory:', demo:true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const lan = baseURL.replace('127.0.0.1', '192.168.1.23')
  const secondNetwork = baseURL.replace('127.0.0.1','10.1.1.123')
  const dns = 'http://kickerboard.home.arpa', ip = 'http://10.77.0.1:18080'
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const reader = await createQrReader(browser)
  const admin = await browser.newPage({ baseURL, ...mobile })
  let shared
  admin.setDefaultTimeout(12000)
  await admin.route('**/api/network', route => {
    assert.equal(route.request().headers()['x-kickerboard-player-qr'],'1')
    return route.fulfill({ json:{ origins:[lan,secondNetwork],vpn:{lan,dns,ip,shared} } })
  })
  // Public sharing must never select the destination for a personal token.
  await admin.route('**/api/share-addresses',route=>route.fulfill({json:{lan:'http://untrusted.example'}}))
  await admin.context().grantPermissions(['clipboard-write','clipboard-read'],{ origin:baseURL })
  await admin.addInitScript(() => {
    window.qrArtwork = []
    const proto = CanvasRenderingContext2D.prototype
    for (const method of ['fillText','drawImage']) {
      const original = proto[method]
      proto[method] = function (item, ...args) {
        window.qrArtwork.push(method === 'fillText' ? item : item.src || '')
        return original.call(this, item, ...args)
      }
    }
  })
  assert.ok((await admin.request.post('/api/auth/admin', { data:{ key:adminKey } })).ok())
  const data = await (await admin.request.get('/api/state')).json()
  const player = data.players[0]
  player.nickname = nickname
  assert.ok((await admin.request.put('/api/state', { data })).ok())
  const tile = admin.locator('.player-tile').filter({ hasText:nickname })
  const dialog = admin.getByRole('dialog', { name:/^(Spieler bearbeiten|Spielerzugang)$/ })
  const qr = dialog.locator('img.login-qr')
  const field = dialog.getByLabel('Zugangslink', { exact:true })
  const current = async () => {
    const res = await admin.request.post('/api/auth/show-link', { data:{ playerId:player.id } })
    assert.ok(res.ok())
    return res.json()
  }
  async function create(lifetime, label) {
    await admin.evaluate(() => { window.qrArtwork.length = 0 })
    const start = Date.now()
    const response = admin.waitForResponse(r => r.url().endsWith('/api/auth/link'))
    await button(dialog, label).tap()
    const res = await response
    assert.equal(res.request().postDataJSON().lifetime, lifetime)
    const link = await res.json()
    if (lifetime === 'forever') assert.equal(link.expiresAt, null)
    else assert.ok(link.expiresAt >= start + 86400000 && link.expiresAt <= Date.now() + 86400000)
    await qr.waitFor()
    assert.ok((await qr.getAttribute('alt')).includes(nickname))
    await qr.evaluate(img => img.decode())
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth && document.documentElement.scrollWidth <= innerWidth))
    const decoded = await scanDownload(admin, reader)
    assert.equal(decoded, await field.inputValue())
    assert.equal(decoded, lan + '/#zugang/' + link.token)
    const artwork = await admin.evaluate(() => window.qrArtwork)
    assert.ok(artwork.includes(nickname))
    assert.ok(artwork.some(text => /Kickerboard/i.test(text)))
    assert.ok(artwork.some(text => text.endsWith('/mark.svg')))
    assert.ok(artwork.some(text => lifetime === 'forever' ? text === 'Unbegrenzt' : text.startsWith('Bis ')))
    return decoded
  }
  async function login(decoded, valid = true) {
    const phone = await browser.newPage({ baseURL, ...mobile })
    phone.setDefaultTimeout(12000)
    const url = new URL(decoded)
    url.hostname = '127.0.0.1' // The temporary server listens on loopback only.
    const response = phone.waitForResponse(r => r.url().endsWith('/api/auth/redeem'))
    await phone.goto(url.href)
    assert.equal((await response).status(), valid ? 200 : 410)
    await button(phone, valid ? 'Spielermenü' : 'Mitspielen').waitFor()
    const { session } = await (await phone.request.get('/api/session')).json()
    assert.equal(session.playerId, valid ? player.id : null)
    assert.equal(session.admin, false)
    assert.equal(new URL(phone.url()).hash, '')
    await phone.close()
  }

  await admin.goto('/#spieler')
  await tile.tap()
  assert.equal(await button(dialog, '24 Stunden').getAttribute('aria-pressed'), 'true')
  const daily = await create('24h', 'Zugangslink erstellen')
  const picker = dialog.getByLabel('Netzwerkadresse für Zugangslink', {exact:true})
  for (const address of [dns, ip]) {
    await picker.selectOption(address)
    await qr.waitFor()
    assert.equal(await field.inputValue(),daily.replace(lan,address))
    assert.equal(await scanDownload(admin,reader),daily.replace(lan,address))
  }
  await picker.selectOption(secondNetwork)
  const changedAddress = daily.replace(lan,secondNetwork)
  await qr.waitFor()
  assert.equal(await scanDownload(admin, reader), changedAddress)
  assert.equal(await field.inputValue(),changedAddress)
  await admin.bringToFront()
  await button(admin,'Kopieren').tap()
  await button(admin,'Kopiert').waitFor()
  assert.equal(await admin.evaluate(()=>navigator.clipboard.readText()), changedAddress)
  await login(daily)
  await login(daily)
  await admin.setViewportSize({ width:320, height:568 })
  shared = dns
  await admin.reload()
  await tile.tap()
  await button(dialog, 'QR-Code anzeigen').tap()
  await qr.waitFor()
  assert.equal(await field.inputValue(), daily.replace(lan,dns))
  assert.equal(await scanDownload(admin, reader), daily.replace(lan,dns))
  assert.match((await picker.locator('option').allTextContents()).join(' '),/LAN \+ VPN/)
  await picker.selectOption(lan)
  assert.equal(await scanDownload(admin,reader),daily)
  shared = undefined
  await button(dialog, 'Link ersetzen').tap()
  await button(dialog, 'Unbegrenzt').tap()
  assert.equal(await button(dialog, 'Unbegrenzt').getAttribute('aria-pressed'), 'true')
  const permanent = await create('forever', 'Neuen Link erstellen')
  assert.notEqual(permanent, daily)
  await login(daily, false)
  await login(permanent)
  await login(permanent)
  await button(dialog, 'Zugangslink deaktivieren').tap()
  assert.ok((await current()).token, 'Opening confirmation must not revoke the link')
  const revoked = admin.waitForResponse(r => r.url().endsWith('/api/auth/revoke-link'))
  await button(admin, 'Deaktivieren').tap()
  assert.ok((await revoked).ok())
  assert.equal((await current()).token, null)
  await login(permanent, false)

  // The saved account name is used when no nickname exists.
  await dialog.waitFor({state:'hidden'})
  await tile.tap()
  await dialog.getByLabel('Spitzname (optional)').fill('')
  await button(dialog,'Speichern').tap()
  await dialog.waitFor({state:'hidden'})
  await admin.locator('.player-tile').filter({hasText:player.name}).tap()
  await admin.evaluate(()=>{window.qrArtwork.length=0})
  await button(dialog,'Zugangslink erstellen').tap()
  await qr.waitFor()
  assert.ok((await qr.getAttribute('alt')).includes(player.name))
  const artwork = await admin.evaluate(()=>window.qrArtwork.join(' '))
  assert.ok(artwork.includes(player.name))
  assert.equal(await scanDownload(admin,reader), await field.inputValue())
})
