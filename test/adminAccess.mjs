import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page,name) => page.getByRole('button',{name,exact:true})

test('A delayed guest response, profile links and expired logins are handled across owner tabs', async t => {
  const root = 'scratch/admin-access-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:true,adminKey,root})
  const delayed = Promise.withResolvers()
  let hold = true
  server.prependListener('request',(request,response)=>{
    if (!hold || request.url !== '/api/session') return
    hold = false
    const end = response.end.bind(response)
    response.end = (...args) => {
      delayed.resolve(()=>end(...args))
      return response
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const context = await browser.newContext({baseURL,viewport:{width:320,height:680},hasTouch:true,isMobile:true})
  context.setDefaultTimeout(12000)
  const first = await context.newPage()
  const owner = await context.newPage()
  const login = '/#admin/'+adminKey
  const read = async () => (await (await context.request.get('/api/session')).json()).session
  const options = button(owner,'Turnieroptionen')
  // The guest poll started before the owner logged in, but finishes afterwards.
  await first.bringToFront()
  await first.goto('/')
  const release = await delayed.promise
  await owner.bringToFront()
  await owner.goto(login)
  await options.waitFor()
  assert.equal(new URL(owner.url()).hash,'')
  await owner.locator('.owner-mode').getByText('Admin').waitFor()
  release()
  await first.bringToFront()
  await button(first,'Turnieroptionen').waitFor()
  assert.equal((await read()).admin,true)
  for (const width of [320,360,375,390,421,481,768,821,960,1011,1200,1440]) {
    await first.setViewportSize({width,height:800})
    assert.ok(await first.locator('header').evaluate(async header=>{
      await document.fonts.ready
      return header.clientHeight <= 116 && document.documentElement.scrollWidth <= innerWidth
    }), 'Header at '+width+'px')
  }
  const playerId = 'demo-jonas'
  const link = await context.request.post('/api/auth/link',{data:{playerId}})
  assert.ok(link.ok())
  const url = '/#zugang/'+(await link.json()).token
  const confirm = first.getByRole('dialog',{name:'Zugang wechseln?'})
  await first.goto(url)
  await button(confirm,'Abbrechen').click()
  await confirm.waitFor({state:'hidden'})
  assert.equal(new URL(first.url()).hash,'')
  assert.equal((await read()).admin,true)
  // Cancel does not spend the invitation. Explicitly changing roles does.
  await first.goto(url)
  await button(confirm,'Zugang wechseln').click()
  await confirm.waitFor({state:'hidden'})
  assert.equal((await read()).playerId,playerId)
  await owner.bringToFront()
  const lost = owner.getByRole('status').filter({hasText:'Admin-Sitzung'})
  await lost.waitFor()
  assert.ok(await options.isHidden())
  await button(owner,'Zugangshinweis schließen').tap()
  await lost.waitFor({state:'hidden'})
  await first.bringToFront()
  await first.goto(login)
  await button(confirm,'Zugang wechseln').click()
  await button(first,'Turnieroptionen').waitFor()
  assert.equal((await read()).admin,true)
  await owner.bringToFront()
  await options.waitFor()
  // Expiry while a form is open must never look like a successful edit.
  await button(owner,'Spiel 1 – Ergebnis bearbeiten').tap()
  await button(owner,'5:1').tap()
  await context.clearCookies()
  await lost.waitFor()
  assert.ok(await options.isHidden())
  assert.ok(await owner.getByRole('dialog').isHidden())
  assert.equal((await read()).admin,false)
  const data = await (await context.request.get('/api/state')).json()
  assert.deepEqual(data.tournaments[0].rounds.at(-1).matches[0].score,[5,3])
  await owner.goto(login)
  await options.waitFor()
  assert.ok(await lost.isHidden())
})
