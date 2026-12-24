import { once } from 'node:events'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createServer } from '../server.ts'
import { managedUpdate } from '../src/managedUpdate.ts'
import { current } from '../src/updates.ts'

test('install requires the owner, a managed server, a newer version and explicit confirmation', async t=>{
  const version = (Number(current.split('.')[0])+1)+'.0.0'
  let requests = 0, restarts = 0
  const installer = managedUpdate('unused',()=>restarts++)
  const adminKey = randomUUID()
  const server = createServer({
    database:':memory:',installer,adminKey,
    updateFetch:async()=>{
      requests++
      return new Response(null,{status:429})
    },
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = 'http://127.0.0.1:'+address.port+'/api/'
  let cookie = ''
  function post(path:string,body:object,origin?:string) {
    return fetch(base+path,{method:'POST',headers:{cookie,'Content-Type':'application/json',...(origin?{origin}:{})},body:JSON.stringify(body)})
  }
  const install = (data:object,origin?:string)=>post('updates/install',data,origin)
  // Startup gate prevents any requests from being handled by a trial process.
  assert.equal((await fetch(base+'state')).status,503)
  installer.activate({phase:'ready'})
  assert.equal((await install({version,confirm:true})).status,403)
  const login = await post('auth/admin',{key:adminKey})
  assert.ok(login.ok)
  cookie = login.headers.get('set-cookie')!.split(';')[0]
  assert.equal((await install({version,confirm:true},'https://invalid.example')).status,403)
  for (const body of [{version},{confirm:true},{version,confirm:false},{version,confirm:true,url:'example'}]) {
    assert.equal((await install(body)).status,400)
  }
  for (const invalid of [current,'0.0.0','latest','2.1.0-beta']) {
    assert.equal((await install({version:invalid,confirm:true})).status,409)
  }
  assert.equal(requests,0)
  assert.equal((await install({version,confirm:true})).status,429)
  const status = await (await fetch(base+'updates/status',{headers:{cookie}})).json()
  assert.equal(status.phase,'failed')
  assert.equal(status.current,current)
  assert.equal(status.target,version)
  assert.equal(requests,1)
  assert.equal(restarts,0)
})
