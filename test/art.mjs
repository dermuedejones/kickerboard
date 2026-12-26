import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {createServer} from '../server.ts'
import {build} from 'vite'
test('Registration, photo upload and local compression of a detailed image after one manual-key request', async t=>{
  const root='scratch/art-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:false,root,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true})
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const field=name=>page.getByLabel(name,{exact:true})
  page.setDefaultTimeout(7500)
  // This reproducible high-detail JPEG exceeds the storage limit even after
  // the original 1440 × 960 encoding at 80% quality.
  const generated = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1536
    canvas.height = 1024
    const ctx = canvas.getContext('2d')
    const pixels = ctx.createImageData(canvas.width,canvas.height)
    let seed = 42
    for (let i=0; i<pixels.data.length; i+=4) {
      seed = Math.imul(seed,1664525) + 1013904223
      pixels.data[i] = seed & 0x80000000 ? 255 : 0
      pixels.data[i+1] = seed & 0x40000000 ? 255 : 0
      pixels.data[i+2] = seed & 0x20000000 ? 255 : 0
      pixels.data[i+3] = 255
    }
    ctx.putImageData(pixels,0,0)
    const image = canvas.toDataURL('image/jpeg',.98)
    const bitmap = await createImageBitmap(await (await fetch(image)).blob())
    canvas.width = 1440
    canvas.height = 960
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    bitmap.close()
    return {image,firstLength:canvas.toDataURL('image/jpeg',.8).length}
  })
  assert.ok(generated.firstLength > 900000)
  const submissions = []
  await page.route('**/api/art',route=>{
    if (route.request().method()==='GET') return route.fulfill({json:{configured:true}})
    submissions.push(route.request().postDataJSON())
    return route.fulfill({json:{image:generated.image}})
  })
  await page.goto(url+'/#admin/'+adminKey)
  await click('Neues Turnier')
  await field('Turniername').fill('Nacht-Cup')
  await page.getByRole('switch',{name:'Anmeldung öffnen',exact:true}).click()
  await page.getByText('Beschreibung & Turnierbild',{exact:true}).click()
  await field('Beschreibung (optional)').fill('Mit Flutlicht')
  await field('Turnierbild hochladen').setInputFiles('public/images/anna.jpg')
  await page.locator('.art-preview img').waitFor()
  const uploaded=await page.locator('.art-preview img').getAttribute('src')
  assert.ok(uploaded.startsWith('data:image/jpeg;base64,'))
  await click('Bild generieren')
  const prompt = field('Bildbeschreibung')
  assert.match(await prompt.inputValue(),/Nacht-Cup.*Mit Flutlicht/)
  await prompt.fill('In der Abendsonne')
  await field('OpenAI API-Key').fill('mock-secret')
  await click('Mit OpenAI generieren')
  await prompt.waitFor({state:'hidden'})
  assert.equal(submissions.length,1)
  assert.equal(submissions[0].prompt,'In der Abendsonne')
  assert.equal(submissions[0].key,'mock-secret')
  const preview = await page.locator('.art-preview img').evaluate(async img=>{
    await img.decode()
    return {length:img.src.length,width:img.naturalWidth,height:img.naturalHeight}
  })
  assert.ok(preview.width > 0 && preview.width <= 1440 && preview.height > 0 && preview.height <= 1024)
  assert.ok(preview.length <= 900000)
  await click('Bild generieren')
  assert.equal(await field('OpenAI API-Key').inputValue(),'')
  await click('Bild generieren')
  await click('Turnier erstellen')
  await page.getByRole('heading',{name:'Nacht-Cup'}).waitFor()
  const data=await (await page.request.get(url+'/api/state')).json()
  assert.equal(data.tournaments[0].registration,true)
  assert.equal(data.tournaments[0].players.length,0)
  assert.ok(data.tournaments[0].image.startsWith('data:image/jpeg;base64,'))
  assert.equal(data.tournaments[0].image.length,preview.length)
  assert.equal(submissions.length,1)
  assert.notEqual(data.tournaments[0].image,uploaded)
  assert.equal(JSON.stringify(data).includes('mock-secret'),false)
  assert.equal(JSON.stringify(data).includes('In der Abendsonne'),false)
  await click('Turnieroptionen')
  await click('Anmeldung schließen')
  await page.getByRole('dialog').waitFor({state:'hidden'})
  assert.equal((await (await page.request.get(url+'/api/state')).json()).tournaments[0].registration,false)
})
