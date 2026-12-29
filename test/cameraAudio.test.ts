import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test, { type TestContext } from 'node:test'
import { createCamera } from '../src/camera.ts'
import type { Tournament } from '../src/types.ts'

const jpeg = readFileSync(new URL('../public/images/anna.jpg', import.meta.url))
const pcm = Buffer.alloc(3200, 7)
const cup:Tournament = {id:'one',name:'Open',date:'2026-01-01',players:[],rounds:[],kind:'day',finished:false}

async function setup(t:TestContext) {
  const state={tournaments:[{...cup},{...cup,id:'two'}]}
  const input={id:'local-mic',name:'USB mic'}
  let samples:(b:Buffer)=>void=()=>{}
  let disconnect:(s:string)=>void=()=>{}
  let count=0
  const service=createCamera({
    async list(){return [{id:'usb',name:'Camera'}]},
    capture(_,onFrame){onFrame(jpeg);return ()=>{}},
    async microphones(){return [input]},
    record(device,send,fail){
      assert.equal(device,input)
      samples=send
      disconnect=fail
      count++
      return ()=>{count--}
    },
  })
  const server=createServer(async (req,res)=>{
    const parts:Buffer[]=[]
    if(req.url?.endsWith('/host') || req.url?.endsWith('/gain')) for await(const part of req) parts.push(part)
    await service(req.url!,req,res,state,{admin:req.headers.authorization==='admin'},
      parts.length?JSON.parse(Buffer.concat(parts).toString()):{})
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{service.close(); server.closeAllConnections();server.close()})
  const address=server.address()
  assert.ok(address && typeof address!=='string')
  const url='http://127.0.0.1:'+address.port+'/api/camera/'
  const call=(path='',method='GET',key='',data?:Buffer,headers:Record<string,string>={})=>fetch(url+'one'+path,{
    method,headers:{authorization:'admin','x-camera-key':key,'content-type':path==='/audio'?'application/octet-stream':'image/jpeg',...headers},
    body:data && new Uint8Array(data),signal:AbortSignal.timeout(6000),
  })
  const command=(action:string,id?:string,headers?:Record<string,string>)=>call('/host','POST','',Buffer.from(JSON.stringify({action,id})),headers)
  const setGain=(id:string,gain:unknown,key='',headers?:Record<string,string>)=>
    call('/gain','POST',key,Buffer.from(JSON.stringify({id,gain})),{'content-type':'application/json',...headers})
  return {state,service,call,command,setGain,url,send:(b:Buffer)=>samples(b),fail:()=>disconnect('Mikrofon belegt'),count:()=>count}
}

// 40 ms of signed samples with both polarities, like a server microphone packet.
function packet(positive:number,negative=-positive) {
  const b=Buffer.alloc(1280)
  for(let i=0;i<b.length;i+=4) {
    b.writeInt16LE(positive,i)
    b.writeInt16LE(negative,i+2)
  }
  return b
}

test('local broadcast gain applies once for all listeners, limits peaks, and survives a microphone restart only on the same feed',async t=>{
  const {call,command,setGain,send,count}=await setup(t)
  const open=async()=>{
    await command('list')
    await command('preview','usb')
    await command('publish')
    const {devices:[{id}]}=await (await command('microphones')).json()
    assert.equal((await command('mic-on',id)).status,200)
    send(packet(1000))
    return id
  }
  assert.equal((await call('/gain')).status,409)
  const mic=await open()
  const read=async()=> (await call('/gain')).json()
  const {id,gain,limited}=await read()
  assert.ok(id)
  assert.equal(gain,100)
  assert.equal(limited,false)
  const restricted:Record<string,string>[]=[{authorization:'guest'},{'x-forwarded-for':'192.168.1.4'}]
  for(const headers of restricted) {
    assert.equal((await call('/gain','GET','',undefined,headers)).status,403)
    assert.equal((await setGain(id,300,'',headers)).status,403)
  }
  for(const value of [-1,401,12.5,'100',null,false,undefined]) {
    assert.equal((await setGain(id,value)).status,400)
  }
  assert.equal((await read()).gain,100)

  const listeners=await Promise.all([call('/audio'),call('/audio')])
  const quiet=packet(1000)
  const hot=packet(32767,-32768)
  send(hot) // The default gain must leave even full-scale samples untouched.
  assert.equal((await read()).limited,false)
  assert.equal((await (await setGain(id,400)).json()).gain,400)
  send(quiet) // Settle the short gain ramp.
  send(quiet)
  send(hot)
  const meter=await read()
  assert.equal(meter.limited,true)
  assert.ok(meter.peak>90 && meter.peak<=100)
  assert.equal(count(),1)
  await command('mic-off')
  const received=await Promise.all(listeners.map(async r=>Buffer.from(await r.arrayBuffer())))
  assert.deepEqual(received[1],received[0])
  const out=received[0], size=quiet.length
  assert.equal(out.length,4*size)
  assert.deepEqual(quiet,packet(1000))
  assert.deepEqual(hot,packet(32767,-32768))
  assert.deepEqual(out.subarray(0,size),hot)
  assert.ok(out.readInt16LE(size+160)>1000 && out.readInt16LE(size+160)<4000)
  assert.deepEqual(out.subarray(2*size,3*size),packet(4000))
  assert.ok(out.readInt16LE(3*size)>30000 && out.readInt16LE(3*size+2)<-30000)

  assert.equal((await setGain(id,200)).status,409)
  await command('mic-on',mic)
  send(quiet)
  assert.notEqual((await read()).id,id)
  assert.equal((await setGain(id,200)).status,409)
  assert.equal((await read()).gain,400)
  await command('stop')
  await open()
  assert.equal((await read()).gain,100)
})

test('browser gain requires the publishing admin and video key, attenuates audio and silences immediately',async t=>{
  const {call,setGain}=await setup(t)
  const {key}=await (await call('','PUT')).json()
  await call('','POST',key,jpeg)
  const {key:audio}=await (await call('/audio','PUT',key)).json()
  const upload=async()=>assert.equal((await call('/audio','POST',audio,packet(1000))).status,204)
  await upload()
  const {id}=await (await call('/gain','GET',key)).json()
  assert.ok(id && id!==key && id!==audio)
  for(const invalid of ['',audio,'wrong',id]) {
    assert.equal((await call('/gain','GET',invalid)).status,403)
    assert.equal((await setGain(id,40,invalid)).status,403)
  }
  const guest={authorization:'guest'}
  assert.equal((await call('/gain','GET',key,undefined,guest)).status,403)
  assert.equal((await setGain(id,50,key,guest)).status,403)
  assert.equal((await setGain(id,50,key)).status,200)
  await upload()
  const listener=await call('/audio')
  await upload()
  assert.equal((await setGain(id,0,key)).status,200)
  await upload()
  assert.equal((await call()).headers.get('x-camera-audio'),listener.headers.get('x-camera-audio'))
  await call('/audio','DELETE',audio)
  assert.deepEqual(Buffer.from(await listener.arrayBuffer()),Buffer.concat([packet(500),packet(0)]))
})

test('server microphone requires published video, local admin and discovered input, closes listeners independently',async t=>{
  const {call,command,url,state,service,count,send,fail}=await setup(t)
  const forwarded={'x-forwarded-for':'192.168.1.4'}
  await command('list')
  assert.equal((await command('preview','usb')).status,200)
  assert.equal((await command('microphones')).status,409)
  assert.equal((await command('mic-on','local-mic')).status,409)
  assert.equal((await fetch(url+'one/audio')).status,204)
  assert.equal((await command('publish')).status,200)
  assert.equal((await command('microphones',undefined,forwarded)).status,403)
  const {devices:[{id}]}=await (await command('microphones')).json()
  assert.notEqual(id,'local-mic')
  assert.equal((await command('mic-on','local-mic')).status,400)
  assert.equal((await command('mic-on',id,forwarded)).status,403)
  assert.equal((await command('mic-on',id,{authorization:'guest'})).status,403)
  assert.equal(count(),0)
  assert.equal((await command('mic-on',id)).status,200)
  assert.equal(count(),1)
  assert.equal((await fetch(url+'one/audio')).status,204)
  send(Buffer.alloc(2,42))
  assert.equal((await fetch(url+'two/audio')).status,204)
  const video=await fetch(url+'one')
  const audio=video.headers.get('x-camera-audio')
  assert.ok(audio)
  assert.equal((await call('/audio','GET','',undefined,{'x-camera-audio':'old'})).status,204)
  assert.equal((await call('/audio','PUT')).status,409)
  const reader=await fetch(url+'one/audio',{headers:{'x-camera-audio':audio},signal:AbortSignal.timeout(5000)})
  assert.equal(reader.status,200)
  assert.equal(reader.headers.get('cache-control'),'no-store')
  send(pcm)
  assert.equal((await command('mic-off')).status,200)
  assert.equal(count(),0)
  assert.deepEqual(Buffer.from(await reader.arrayBuffer()),pcm)
  send(pcm)
  assert.equal((await fetch(url+'one/audio')).status,204)
  assert.equal((await fetch(url+'one')).status,200)
  await command('mic-on',id)
  fail()
  assert.equal(count(),0)
  assert.equal((await (await call('/host')).json()).audioError,'Mikrofon belegt')
  assert.equal((await (await call('/host','GET','',undefined,forwarded)).json()).audioError,undefined)
  await command('mic-on',id)
  send(pcm)
  assert.notEqual((await fetch(url+'one')).headers.get('x-camera-audio'),audio)
  state.tournaments[0].finished=true
  service.prune(state)
  assert.equal(count(),0)
  assert.equal((await fetch(url+'one/audio')).status,404)
})

test('browser microphone leases are scoped to a live video, isolated from other publishers and never revive on late packets',async t=>{
  const {call,url}=await setup(t)
  const guest={authorization:'guest'}
  const {key}=await (await call('','PUT')).json()
  assert.equal((await call('/audio','PUT',key)).status,409)
  await call('','POST',key,jpeg)
  const etag=(await call()).headers.get('etag')!
  assert.equal((await call('/audio','PUT',key,undefined,guest)).status,403)
  assert.equal((await call('/audio','PUT','wrong')).status,403)
  const {key:audio}=await (await call('/audio','PUT',key)).json()
  assert.notEqual(audio,key)
  assert.equal((await call('/audio','POST',audio,pcm,guest)).status,403)
  assert.equal((await call('/audio','POST',key,pcm)).status,409)
  assert.equal((await call('/audio','POST',audio,Buffer.alloc(3))).status,400)
  assert.equal((await call('/audio','POST',audio,Buffer.alloc(8002))).status,413)
  assert.equal((await call('/audio','POST',audio,pcm,{'content-type':'image/jpeg'})).status,415)
  assert.equal((await call('/audio','POST',audio,pcm)).status,204)
  const unchanged=await call('','GET','',undefined,{'if-none-match':etag})
  assert.equal(unchanged.status,304)
  const id=unchanged.headers.get('x-camera-audio')
  assert.ok(id && id!==key && id!==audio)
  const listener=await fetch(url+'one/audio',{signal:AbortSignal.timeout(5000)})
  assert.equal((await call('/audio','POST',audio,pcm)).status,204)
  assert.equal((await call('/audio','DELETE',audio)).status,204)
  assert.deepEqual(Buffer.from(await listener.arrayBuffer()),pcm)
  assert.equal((await call('/audio')).status,204)
  const {key:next}=await (await call('/audio','PUT',key)).json()
  assert.equal((await call('/audio','POST',audio,pcm)).status,409)
  assert.equal((await call('/audio','DELETE',audio)).status,409)
  assert.equal((await call('/audio','POST',next,pcm)).status,204)
  const listening=await fetch(url+'one/audio',{signal:AbortSignal.timeout(5000)})
  await call('','DELETE',key)
  assert.equal((await listening.arrayBuffer()).byteLength,0)
  assert.equal((await call('/audio','POST',next,pcm)).status,409)
  assert.equal((await call('/audio')).status,204)
})
