import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

test('A participant can switch tournament views and score the highlighted pairing without losing the queue order', async t => {
  const root = 'scratch/matchday-dist'
  await build({ build: { outDir: root }, logLevel: 'error' })
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, root, adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const baseURL = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' })
  t.after(() => browser.close())
  const admin = (await browser.newContext({ baseURL })).request
  assert.ok((await admin.post('/api/auth/admin', { data: { key: adminKey } })).ok())
  const read = async () => (await (await admin.get('/api/state')).json()).tournaments[0].rounds.at(-1).matches
  const data = await (await admin.get('/api/state')).json()
  const cup = data.tournaments[0]
  const round = cup.rounds.at(-1)
  round.sequential = true
  const current = round.matches[2]
  const playerId = current.a[0]
  round.matches.push({ id: 'later', a: [cup.players[1]], b: [cup.players[2]], score: null })
  assert.ok((await admin.put('/api/state', { data })).ok())
  const { token } = await (await admin.post('/api/auth/link', { data: { playerId } })).json()
  const phone = await browser.newPage({ baseURL, viewport: { width:390, height:844 }, isMobile:true, hasTouch:true })
  phone.setDefaultTimeout(9000)
  const button = name => phone.getByRole('button', { name, exact:true })
  const dock = phone.getByRole('group', { name:'Turnieransichten' })
  const turn = phone.locator('.my-turn')
  const score = button('Spiel 3 – Ergebnis eintragen')
  await phone.goto('/#zugang/' + token)
  await phone.locator('.toast .dismiss-button').tap()
  await turn.getByText('Du bist dran!', {exact:true}).waitFor()
  assert.equal(await phone.locator('.turn-call:visible').count(), 1)
  assert.equal(await phone.locator('.match-card').first().locator('[data-react=match]').getAttribute('data-target'), current.id)
  assert.deepEqual(await phone.locator('.played-section .score').allTextContents(), ['5:3','2:5'])
  for (const width of [320,390,768]) {
    await phone.setViewportSize({width,height:width===320 ? 640 : 844})
    await phone.evaluate(()=>document.fonts.ready)
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
    const position = await dock.boundingBox()
    const box = await score.boundingBox()
    assert.ok(box.y + box.height <= position.y, 'Score button must fit above mobile navigation')
    assert.deepEqual(await dock.locator('button').allInnerTexts(), ['Spielplan','Tabelle','Alle Spiele','Kamera','Galerie'])
    assert.ok(await dock.locator('button').evaluateAll(tabs=>tabs.every(el=>el.clientHeight>=44 && el.clientWidth>=44)))
    await phone.evaluate(()=>window.scrollTo(0, document.documentElement.scrollHeight))
    assert.equal((await dock.boundingBox()).y,position.y)
    await button('Spielplan').tap()
  }
  // The colored turn alert is inline on a tinted card in this view. A global
  // banner color on top of it can make the text almost invisible at night.
  await button('Weitere Optionen').tap()
  await button('Dunkelmodus').tap()
  for (const palette of ['Weihnachten','Geburtstag','Party','Klassisch']) {
    await button('Weitere Optionen').tap()
    await button('Darstellung').tap()
    await button(palette).tap()
    await button('Fertig').tap()
    const contrast = await turn.evaluate(card=>{
      function luminance(rgb) {
        const [r,g,b] = rgb.match(/\d+/g).map(n=>Number(n)/255).map(v=>
          v<=0.04045 ? v/12.92 : ((v+0.055)/1.055)**2.4)
        return r*.2126 + g*.7152 + b*.0722
      }
      function ratio(fg,bg) {
        const a = luminance(getComputedStyle(fg).color)
        const b = luminance(getComputedStyle(bg).backgroundColor)
        return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
      }
      const action = card.querySelector('.enter-score')
      return [ratio(card.querySelector('.turn-call strong'),card),ratio(action,action)]
    })
    assert.ok(contrast.every(value=>value>=4.5),palette+' text contrast '+contrast)
  }
  await button('Tabelle').tap()
  await phone.getByRole('dialog').locator('.rankings').waitFor()
  await button('Schließen').tap()
  await button('Galerie').tap()
  await phone.getByRole('heading', {name:'Fotogalerie'}).waitFor()
  assert.equal(await phone.locator('.turn-call:visible').count(),1)
  await phone.locator('.turn-call:visible .dismiss-button').tap()
  await button('Spielplan').tap()
  await score.waitFor()
  assert.equal(await phone.locator('.turn-call:visible').count(),0)
  const toggle = phone.locator('.played-toggle')
  await toggle.tap()
  assert.equal(await phone.locator('.played-match').count(),0)
  await toggle.tap()
  await phone.locator('.played-section .reaction').first().tap()
  await phone.locator('.emoji-picker').getByRole('button',{name:'⚽',exact:true}).tap()
  await phone.locator('.played-section .reaction[data-mine="⚽"]').waitFor()
  assert.equal(await phone.getByRole('dialog').count(),0)
  await score.tap()
  await button('5:1').tap()
  await button('5:1 speichern').tap()
  await turn.waitFor({state:'hidden'})
  const actual = await read()
  assert.deepEqual(actual.map(m=>m.id),round.matches.map(m=>m.id))
  assert.deepEqual(actual.map(m=>m.score),[[5,3],[2,5],[5,1],null])
  assert.equal(await phone.locator('.turn-call:visible').count(),0)
})
