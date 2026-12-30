import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:https'
import test from 'node:test'
import { createServer } from '../server.ts'
import { localHttps } from '../src/localHttps.ts'
import { demoId } from '../src/seed.ts'

test('trusted HTTPS serves the worker and advertises the chosen LAN name for access links', async t=>{
  mkdirSync('scratch',{recursive:true})
  const dir=mkdtempSync('scratch/tls-api-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const host='kickerboard.fritz.box'
  const tls=localHttps({args:[],env:{HTTPS_HOST:host},dir,addresses:['192.168.178.44']})!
  const ca=readFileSync(tls.rootPath!)
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',root:'public',tls,adminKey,demo:true})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const address=server.address()
  assert.ok(address && typeof address==='object')
  const port=address.port
  let cookie=''
  function send(path:string,body?:object,servername=host) {
    return new Promise<{status?:number,text:string}>((resolve,reject)=>{
      const req=request({
        host:'127.0.0.1',port,servername,ca,path,agent:false,method:body?'POST':'GET',
        headers:{Host:host+':'+port,Origin:'https://'+host+':'+port,'Content-Type':'application/json',cookie},
      },res=>{
        const set=res.headers['set-cookie']?.[0]
        if (set) {
          assert.match(set,/; Secure/)
          cookie=set.split(';')[0]
        }
        let text=''
        res.setEncoding('utf8')
        res.on('data',chunk=>{text+=chunk})
        res.on('end',()=>resolve({status:res.statusCode,text}))
      })
      req.on('error',reject)
      req.end(body && JSON.stringify(body))
    })
  }
  await assert.rejects(send('/sw.js',undefined,'other.fritz.box'),{code:'ERR_TLS_CERT_ALTNAME_INVALID'})
  assert.match((await send('/sw.js')).text,/showNotification/)
  assert.equal((await send('/api/auth/admin',{key:adminKey})).status,200)
  assert.ok(cookie)
  const camera = await send('/api/camera/'+demoId+'/host')
  assert.deepEqual(JSON.parse(camera.text),{allowed:true,phase:'off',videoOnly:true})
  const info=await send('/api/network')
  assert.deepEqual(JSON.parse(info.text),{origins:['https://'+host+':'+port]})
  assert.equal((await send('/api/network/settings',{hostname:'other.fritz.box',revision:0})).status,400)
  assert.equal((await send('/api/network/settings',{hostname:host,revision:0})).status,200)
  assert.equal(JSON.parse((await send('/api/network')).text).preferredOrigin,'https://'+host+':'+port)
  assert.equal((await send('/data/https/Kickerboard-CA.key')).status,404)
  assert.equal((await send('/data/https/Kickerboard.key')).status,404)
})
