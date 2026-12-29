import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from '../server.ts'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const shot = async (page,name) => {
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  if (process.env.CAMERA_SHOTS) await page.screenshot({path:process.env.CAMERA_SHOTS+'/'+name+'.png',animations:'disabled'})
}

test('live microphone opt-in on host and browser, playback on phone and dashboard, independent mute and cleanup',async t=>{
  const root = 'scratch/camera-audio-dist'
  await build({build:{outDir:root},logLevel:'error'})
  const adminKey = crypto.randomUUID()
  const jpeg = readFileSync('public/images/anna.jpg')
  let microphones = 0
  const cameraSource = {
    async list(){return [{id:'cam',name:'USB-Kamera'}]},
    capture(_device,frame){
      frame(jpeg)
      const timer=setInterval(()=>frame(jpeg),125)
      return ()=>clearInterval(timer)
    },
    async microphones(){return [{id:'test',name:'Tischmikrofon'}]},
    record(input,send){
      assert.equal(input.id,'test')
      microphones++
      const pcm=Buffer.alloc(1280)
      for(let i=0;i<640;i++) pcm.writeInt16LE(Math.round(1000*Math.sin(i*Math.PI/16)),2*i)
      const timer=setInterval(()=>send(pcm),40)
      return ()=>{clearInterval(timer);microphones--}
    },
  }
  const server = createServer({database:':memory:',demo:true,adminKey,root,cameraSource})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const baseURL = 'http://127.0.0.1:'+server.address().port
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
  t.after(()=>browser.close())
  const errors=[]
  async function visit(admin=false, dashboard=false) {
    const page=await browser.newPage({baseURL,viewport:dashboard?{width:1280,height:760}:
      admin?{width:1270,height:960}:{width:360,height:800},reducedMotion:'reduce'})
    page.setDefaultTimeout(15000)
    page.on('pageerror',e=>errors.push(e.message))
    if (admin) assert.ok((await page.request.post('/api/auth/admin',{data:{key:adminKey}})).ok())
    // Verify that non-silent samples reach Web Audio, not just a changed button.
    await page.addInitScript(()=>{
      window.blocks=0
      window.mics=[]
      const start=AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start=function(...args){
        if (this.buffer?.sampleRate===16000 && this.buffer.getChannelData(0).some(x=>Math.abs(x)>0.001)) window.blocks++
        return start.apply(this,args)
      }
      const media=navigator.mediaDevices
      const get=media.getUserMedia.bind(media)
      media.getUserMedia=async constraints=>{
        if (constraints.audio && window.refuse) throw new DOMException('Denied','NotAllowedError')
        const stream=await get(constraints)
        window.mics.push(...stream.getAudioTracks())
        return stream
      }
    })
    await page.goto(dashboard?'/#dashboard/demo-cup':'/#turnier/demo-cup')
    if (!dashboard) await button(page,'Tischkamera').click()
    return page
  }
  async function listen(page) {
    await button(page,'Ton einschalten').waitFor()
    const before=await page.evaluate(()=>window.blocks)
    await button(page,'Ton einschalten').click()
    await page.waitForFunction(count=>window.blocks>count+2,before)
  }
  const viewer=await visit()
  const board=await visit(false,true)
  const host=await visit(true)
  await button(host,'Server-PC').click()
  await button(host,'Kameras suchen').click()
  await button(host,'Vorschau starten').click()
  await button(host,'Live übertragen').waitFor()
  assert.equal(await button(host,'Mikrofone suchen').count(),0)
  await button(host,'Live übertragen').click()
  await button(host,'Mikrofone suchen').click()
  await host.getByLabel('Server-Mikrofon').selectOption({label:'Tischmikrofon'})
  assert.equal(microphones,0)
  await button(host,'Mikrofon einschalten').click()
  await host.getByText('Mikrofon live',{exact:true}).waitFor()
  await shot(host,'server')
  await host.close()
  assert.equal(microphones,1)
  await button(viewer,'Ton einschalten').waitFor()
  await button(board,'Ton einschalten').waitFor()
  assert.equal(await viewer.evaluate(()=>window.blocks),0)
  assert.equal(await board.evaluate(()=>window.blocks),0)
  await listen(viewer)
  await shot(viewer,'phone')
  await listen(board)
  await shot(board,'dashboard')
  await button(viewer,'Ton ausschalten').click()
  await button(viewer,'Ton einschalten').waitFor()
  const operator=await visit(true)
  await button(operator,'Mikrofon ausschalten').click()
  await board.locator('.tv-camera-sound').waitFor({state:'hidden'})
  await viewer.locator('.camera-sound').waitFor({state:'hidden'})
  assert.equal(microphones,0)
  assert.ok(await viewer.locator('.camera-stage img').isVisible())
  await button(operator,'Übertragung beenden').click()
  await viewer.getByText('Keine Liveübertragung').waitFor()

  await button(operator,'Browser').click()
  await button(operator,'Kamera öffnen').click()
  await button(operator,'Live übertragen').click()
  await button(operator,'Mikrofon einschalten').waitFor()
  assert.equal(await operator.evaluate(()=>window.mics.length),0)
  await operator.evaluate(()=>{window.refuse=true})
  await button(operator,'Mikrofon einschalten').click()
  await operator.getByText(/Erlaube den Mikrofonzugriff für diese Seite/).waitFor()
  assert.ok(await button(operator,'Übertragung beenden').isVisible())
  await operator.evaluate(()=>{window.refuse=false})
  await button(operator,'Mikrofon einschalten').click()
  await operator.getByText('Mikrofon live',{exact:true}).waitFor()
  await shot(operator,'browser')
  await listen(viewer)
  await button(operator,'Spielplan').click()
  await operator.locator('.camera-tab .mic-live').waitFor()
  await button(operator,'Tischkamera').click()
  await button(operator,'Mikrofon ausschalten').click()
  await viewer.locator('.camera-sound').waitFor({state:'hidden'})
  assert.deepEqual(await operator.evaluate(()=>window.mics.map(m=>m.readyState)),['ended'])
  assert.ok(await viewer.locator('.camera-stage img').isVisible())
  await button(operator,'Mikrofon einschalten').click()
  await button(viewer,'Ton einschalten').waitFor()
  await button(operator,'Übertragung beenden').click()
  await viewer.getByText('Keine Liveübertragung').waitFor()
  assert.deepEqual(await operator.evaluate(()=>window.mics.map(m=>m.readyState)),['ended','ended'])
  assert.deepEqual(errors,[])
})
