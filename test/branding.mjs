import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page,name) => page.getByRole('button',{name,exact:true})

test('custom title and icon sync across devices and support uploads, server-key generation and reset',async t=>{
  const root = 'scratch/branding-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const saved = process.env.OPENAI_API_KEY
  delete process.env.OPENAI_API_KEY
  t.after(()=>{
    if (saved === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = saved
  })
  const requests = []
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/images/generations')
    assert.equal(new Headers(options.headers).get('authorization'),'Bearer mock-branding-key')
    requests.push(JSON.parse(options.body))
    return Response.json({data:[{b64_json:readFileSync('public/kickerboard-512.png').toString('base64')}]})
  })
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:true,adminKey,root})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const owner = await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  const guest = await browser.newPage({baseURL,viewport:{width:1280,height:840}})
  const issues = []
  for (const page of [owner,guest]) {
    page.setDefaultTimeout(12000)
    page.on('pageerror',err=>issues.push(err.message))
  }
  assert.ok((await owner.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
  const state = await (await owner.request.get('/api/state')).json()
  await owner.goto('/#turniere')
  await guest.goto('/#turniere')
  const dialog = owner.getByRole('dialog')
  const preview = dialog.locator('.branding-preview img')
  const title = dialog.getByLabel('Seitentitel',{exact:true})
  const save = async ()=>{
    const response = owner.waitForResponse(r=>r.url().endsWith('/api/branding'))
    await button(dialog,'Speichern').tap()
    const result = await response
    assert.ok(result.ok(),await result.text())
    await dialog.waitFor({state:'hidden'})
  }
  const open = async ()=>{
    await button(owner,'Einstellungen').tap()
    await button(dialog,'Seitentitel & Symbol').tap()
    await title.waitFor()
  }
  const shows = async (page,name)=>{
    await page.waitForFunction(value=>document.title===value && document.querySelector('.brand')?.textContent===value,name)
  }
  await shows(guest,'Kickerboard')
  await open()
  assert.equal(await title.inputValue(),'Kickerboard')
  await button(dialog,'Symbol generieren').tap()
  await dialog.getByText(/Auf dem Server fehlt/).waitFor()
  assert.ok(await button(dialog,'Mit OpenAI generieren').isDisabled())
  await button(dialog,'Symbol generieren').tap()
  const long = 'FC Flutlicht & Freunde '+ 'W'.repeat(36)
  await title.fill(long)
  await dialog.getByLabel('Symboldatei').setInputFiles('public/images/anna.jpg')
  await dialog.locator('.branding-preview img[src^="data:image/png"]').waitFor()
  await shows(owner,'Kickerboard')
  await save()
  await shows(owner,long)
  await shows(guest,long)
  for (const width of [320,375,590,768,821,1024,1440]) {
    await owner.setViewportSize({width,height:840})
    assert.ok(await owner.locator('.bar').evaluate(el=>{
      const brand = el.querySelector('.brand').getBoundingClientRect()
      const tools = el.querySelector('.tools').getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth+3 && Math.abs(brand.y+brand.height/2-tools.y-tools.height/2)<3
    }), 'Header fits '+width)
  }
  await owner.setViewportSize({width:320,height:680})
  const uploaded = await guest.locator('.brand img').getAttribute('src')
  assert.match(uploaded,/^\/kickerboard-512.png\?v=1$/)
  assert.equal(await guest.locator('link[rel=icon]').getAttribute('href'),uploaded)
  assert.equal(await guest.locator('.brand img').evaluate(img=>getComputedStyle(img).filter),'none')
  const manifest = await (await guest.request.get('/manifest.webmanifest')).json()
  assert.equal(manifest.name,long)
  for (const icon of manifest.icons) {
    const file = await guest.request.get(icon.src)
    assert.equal(file.headers()['content-type'],'image/png')
    assert.equal((await file.body()).readUInt32BE(16),Number(icon.sizes.split('x')[0]))
  }
  await guest.goto('/#dashboard/'+state.tournaments[0].id)
  await guest.locator('.tv-titlebar img').waitFor()
  assert.equal(await guest.locator('.tv-titlebar img').getAttribute('src'),uploaded)
  process.env.OPENAI_API_KEY = 'mock-branding-key'
  await open()
  await title.fill('Flutlicht-Cup')
  await button(dialog,'Symbol generieren').tap()
  const prompt = dialog.getByRole('textbox',{name:'Bildbeschreibung'})
  assert.match(await prompt.inputValue(),/Flutlicht-Cup/)
  await prompt.fill('Kickerfigur auf grünem Grund')
  assert.equal(requests.length,0)
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
  const generation = owner.waitForResponse(r=>r.url().endsWith('/api/art') && r.request().method()==='POST')
  await button(dialog,'Mit OpenAI generieren').tap()
  assert.deepEqual((await generation).request().postDataJSON(),{kind:'icon',prompt:'Kickerfigur auf grünem Grund'})
  await dialog.locator('.branding-preview img[src^="data:image/png"]').waitFor()
  assert.equal(requests.length,1)
  assert.equal(requests[0].size,'1024x1024')
  assert.equal(requests[0].output_format,'png')
  await shows(guest,long)
  await save()
  await shows(guest,'Flutlicht-Cup')
  await guest.reload()
  await guest.locator('.tv-titlebar img[src$="v=2"]').waitFor()
  assert.equal(await guest.title(),'Flutlicht-Cup')
  await open()
  await button(dialog,'Titel zurücksetzen').tap()
  assert.equal(await preview.getAttribute('src'),'/kickerboard-512.png?v=2')
  await button(dialog,'Symbol zurücksetzen').tap()
  assert.equal(await preview.getAttribute('src'),'/mark.svg')
  await save()
  await shows(guest,'Kickerboard')
  assert.equal(await guest.locator('link[rel=icon]').getAttribute('href'),'/mark.svg')
  assert.equal(await guest.locator('.tv-titlebar img').getAttribute('src'),'/mark.svg')
  assert.deepEqual(await (await owner.request.get('/api/state')).json(),state)
  assert.deepEqual(issues,[])
})
