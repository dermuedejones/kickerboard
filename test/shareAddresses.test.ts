import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as httpServer, type Server } from 'node:http'
import test from 'node:test'
import { createServer } from '../server.ts'
import { createShareAddresses } from '../src/shareAddresses.ts'
import { gamePath, shareChoices, tunnelOrigin } from '../src/shareUrls.ts'

const lan = 'https://kickerboard.local:8443'
const dns = 'http://table-2.home.arpa'
const ip = tunnelOrigin
const unavailable = {lan:null,dns:null,ip:null}
const valid = {enabled:true,kickerboard:{lan:lan+'/',dns:dns+'/',ip:ip+'/'}}

async function start(server:Server) {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return String(address.port)
}

test('loopback discovery forwards no user data, shares only this game and refreshes on reopen', async t => {
  let enabled = true
  const requests:string[] = []
  const hub = httpServer((req,res)=>{
    requests.push(req.method+' '+req.url)
    assert.equal(req.headers.cookie,undefined)
    assert.equal(req.headers.authorization,undefined)
    assert.equal(req.headers['x-forwarded-host'],undefined)
    res.setHeader('content-type','application/json; charset=utf-8')
    res.end(JSON.stringify({...valid,enabled,crazywords2go:{lan:'http://other.local/'},secret:'only-in-hub'}))
  })
  t.after(()=>hub.listening ? hub[Symbol.asyncDispose]() : undefined)
  const previous = process.env.PI2HELP_PORT
  process.env.PI2HELP_PORT = await start(hub)
  t.after(()=>{if (previous) process.env.PI2HELP_PORT=previous; else delete process.env.PI2HELP_PORT})
  const server = createServer({database:':memory:'})
  t.after(()=>server[Symbol.asyncDispose]())
  const url = 'http://127.0.0.1:'+await start(server)+'/api/share-addresses'
  const headers = {cookie:'private=test',authorization:'Bearer test','x-forwarded-host':'play.example.org'}
  assert.equal((await fetch(url,{method:'POST'})).status,405)
  assert.equal((await fetch(url,{headers:{'sec-fetch-site':'cross-site'}})).status,403)
  const response = await fetch(url+'?url=http://other.local',{headers})
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.deepEqual(await response.json(),{lan,dns,ip})
  enabled = false
  assert.deepEqual(await (await fetch(url)).json(),{lan,dns:null,ip:null})
  assert.deepEqual(requests,['GET /api/vpn-links','GET /api/vpn-links'])
})

test('bad ports, unreachable hub, redirect, slow, invalid or oversized response keep standalone operation', async t => {
  let status = 200
  let response = ''
  let followed = false
  const hub = httpServer((req,res)=>{
    if (req.url !== '/api/vpn-links') followed = true
    if (status === 0) return
    res.writeHead(status,{'content-type':'application/json',location:'/redirect'})
    res.end(response)
  })
  t.after(()=>hub.listening ? hub[Symbol.asyncDispose]() : undefined)
  const port = await start(hub)
  const load = createShareAddresses(port)
  for (const bad of ['', '80', '0', '-1', '65536', port+'@other.local',port+'/']) {
    assert.deepEqual(await createShareAddresses(bad)(),unavailable)
  }
  for (const body of ['{','null',JSON.stringify({...valid,enabled:'yes'}),JSON.stringify({...valid,pad:'x'.repeat(8192)})]) {
    response = body
    assert.deepEqual(await load(),unavailable)
  }
  for (const invalid of [
    {lan:'http://x@y.local/',dns:'http://another.example/',ip:'http://10.77.0.1:8088/'},
    {lan:'http://127.0.0.1/',dns:'http://admin.home.arpa:8088/',ip:'http://10.77.0.1:18081/'},
    {lan:'http://x.local/#admin/secret',dns:'http://a.b.home.arpa/',ip:ip+'/?auth=1'},
    {lan:ip,dns:'https://table.home.arpa/',ip:'http://127.0.0.1:18080/'},
  ]) {
    response = JSON.stringify({enabled:true,kickerboard:invalid})
    assert.deepEqual(await load(),unavailable)
  }
  response = JSON.stringify(valid)
  status = 302
  assert.deepEqual(await load(),unavailable)
  assert.equal(followed,false)
  status = 0
  assert.deepEqual(await load(),unavailable)
  await hub[Symbol.asyncDispose]()
  assert.deepEqual(await load(),unavailable)
})

test('automatic sharing keeps the current proxy or VPN origin, including when the hub is down', () => {
  const links = {lan,dns,ip}
  for (const origin of [lan,dns,ip]) {
    assert.deepEqual(shareChoices(origin,links,[]).map(c=>c.origin),[origin,lan,dns,ip])
  }
  const proxy = 'https://table.example.org:7456'
  assert.equal(shareChoices(proxy,links,[lan])[0].origin,proxy)
  assert.equal(shareChoices('http://127.0.0.1:3000',unavailable,[lan])[0].origin,lan)
  assert.deepEqual(shareChoices(dns,unavailable,[]).map(c=>c.origin),[dns,dns])
  assert.equal(shareChoices(ip,unavailable,[])[0].origin,ip)
  assert.equal(shareChoices(lan,{lan,dns:null,ip},[]).some(c=>c.origin===dns),false)
})

test('ordinary home DNS and custom ports do not imply a WireGuard endpoint', () => {
  for (const address of [dns,'https://table.home.arpa:8443','https://10.77.0.1:4433']) {
    const choices = shareChoices(address,unavailable,[address])
    assert.equal(choices[0].origin,address)
    assert.ok(choices.every(c=>c.origin === address && !c.tunnel))
  }
  assert.equal(shareChoices('http://localhost:3000',{...unavailable,ip},[])[0].origin,ip)
  assert.ok(shareChoices(dns,{...unavailable,dns},[]).every(c=>c.origin === dns))
})

test('public QR links preserve game routes while excluding credentials', () => {
  assert.equal(gamePath(new URL(lan+'/index.html#turnier/cup_1')),'/index.html#turnier/cup_1')
  for (const kind of ['admin','adminqr','mitadmin','zugang']) {
    assert.equal(gamePath(new URL(lan+'/?token=private#'+kind+'/private')),'/')
  }
})

test('VPN administration requires Kickerboard login and only the owner can issue QR codes or invites', async t => {
  let advertised = valid.kickerboard
  const hub = httpServer((req,res)=>{
    assert.equal(req.headers.cookie,undefined)
    assert.equal(req.url,'/api/vpn-links')
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify({...valid,kickerboard:advertised}))
  })
  t.after(()=>hub[Symbol.asyncDispose]())
  const previous = process.env.PI2HELP_PORT
  process.env.PI2HELP_PORT = await start(hub)
  t.after(()=>{if (previous) process.env.PI2HELP_PORT=previous; else delete process.env.PI2HELP_PORT})
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:true,adminKey})
  t.after(()=>server[Symbol.asyncDispose]())
  const url = 'http://127.0.0.1:'+await start(server)+'/api/'
  function browser() {
    let cookie = ''
    return async (path:string,body?:object,playerQr=false) => {
      const headers = {
        cookie,'content-type':'application/json',[playerQr ? 'x-kickerboard-player-qr' : 'x-kickerboard-admin-qr']:'1',
        'x-forwarded-host':'10.77.0.1:18080','x-forwarded-proto':'http',origin:ip,
      }
      const result = await fetch(url+path,{headers,method:body ? 'POST' : 'GET',body:JSON.stringify(body)})
      const login = result.headers.getSetCookie().find(s=>s.startsWith('kicker_session='))
      if (login) cookie = login.split(';')[0]
      return result
    }
  }
  const owner = browser(), player = browser()
  assert.equal((await owner('network')).status,403)
  assert.equal((await owner('auth/owner-qr',{})).status,403)
  assert.equal((await owner('auth/admin',{key:adminKey})).status,200)
  const info = await (await owner('network')).json()
  assert.deepEqual(info.vpn,{lan,dns,ip})
  assert.ok(!info.origins.includes(lan),'The direct backend has a different port')
  assert.deepEqual((await (await owner('network',undefined,true)).json()).vpn,{lan,dns,ip})
  advertised = {...advertised,lan:'http://untrusted.example/'}
  assert.equal((await (await owner('network')).json()).vpn.lan,null)
  assert.deepEqual((await (await owner('network',undefined,true)).json()).vpn,{lan:null,dns,ip})
  assert.equal((await player('network',undefined,true)).status,403)
  const {token:code} = await (await owner('auth/owner-qr',{})).json()
  assert.equal((await browser()('auth/redeem-owner-qr',{token:code})).status,200)
  const playerId = (await (await owner('state')).json()).players[0].id
  for (const [issue,redeem] of [['link','redeem'],['admin-link','redeem-admin']]) {
    const {token} = await (await owner('auth/'+issue,{playerId})).json()
    assert.equal((await player('auth/'+redeem,{token})).status,200)
  }
  assert.equal((await (await player('network')).json()).vpn,undefined)
  assert.equal((await (await player('session')).json()).session.admin,true)
  assert.equal((await player('auth/owner-qr',{})).status,403)
  assert.equal((await player('auth/admin-link',{playerId})).status,403)
})
