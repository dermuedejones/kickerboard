import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as httpServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { current } from '../src/updates.ts'

async function fixture(t: TestContext) {
  const key = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: false, adminKey: key, httpHostname: 'table-1.local' })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { if (server.listening) await server[Symbol.asyncDispose]() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return { server, key, port: address.port }
}

test('CLI follows the managed Pi2help port override and uses the public shared hostname for credentials', {
  skip:process.platform !== 'linux',
}, async t => {
  const dns = 'http://kickerboard.home.arpa'
  const https = 'https://kickerboard.home.arpa'
  const lan = 'http://table-1.local'
  const ip = 'http://10.77.0.1:18080'
  let shared:string|null = dns+'/'
  let enabled = true
  let lookups = 0
  const hub = httpServer((req,res)=>{
    lookups++
    assert.equal(req.url,'/api/vpn-links')
    assert.equal(req.headers.cookie,undefined)
    assert.equal(req.headers.authorization,undefined)
    assert.equal(req.headers['x-kickerboard-links'],undefined)
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify({enabled,kickerboard:{shared,https:https+'/',dns:dns+'/',lan:lan+'/',ip:ip+'/'}}))
  })
  hub.listen(0,'127.0.0.1')
  await once(hub,'listening')
  t.after(()=>hub[Symbol.asyncDispose]())
  const address = hub.address()
  assert.ok(address && typeof address === 'object')
  const old = process.env.PI2HELP_PORT
  process.env.PI2HELP_PORT = String(address.port)
  t.after(()=>{if(old) process.env.PI2HELP_PORT = old; else delete process.env.PI2HELP_PORT})
  const {port,key,server} = await fixture(t)
  // The actual ephemeral socket stays isolated from the real service. Its
  // advertised port must match the one the CLI expects from the drop-in.
  t.mock.method(server,'address',()=>({family:'IPv4',address:'127.0.0.1',port:3001}))
  server.prependListener('request',req=>{
    assert.equal(req.url,'/api/health')
    assert.equal(req.headers.host,'localhost')
    assert.ok(!JSON.stringify(req.headers).includes(key))
  })
  const dir = mkdtempSync(join(tmpdir(),'Kickerboard port '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir,'data'))
  writeFileSync(join(dir,'data/admin.key'),key)
  writeFileSync(join(dir,'server.ts'),'throw Error("CLI must not start this server")')
  const cli = join(import.meta.dirname,'../scripts/kickerboard.mjs')
  const preload = join(dir,'fixture.mjs')
  // Model the two root-owned files in memory. Redirect the expected
  // listener to our ephemeral test port and prevent all other HTTP calls.
  writeFileSync(preload,`
    import fs from 'node:fs'
    import http from 'node:http'
    import {syncBuiltinESMExports} from 'node:module'
    const unit = '/etc/systemd/system/kickerboard.service'
    const data = new Map([
      [unit,'# Managed by Kickerboard install-systemd.sh\\nWorkingDirectory='+process.cwd()+'\\nEnvironment=PORT=80\\n'],
      [unit+'.d/90-pi2help-port.conf','# Managed by Pi2help move-kickerboard.sh\\n[Service]\\nEnvironment=PORT=3001\\n']
    ])
    const {existsSync,readFileSync} = fs
    fs.existsSync = path=>data.has(path) || existsSync(path)
    fs.readFileSync = (path,...args)=>data.get(path) ?? readFileSync(path,...args)
    const {request} = http
    http.request = (options,cb)=>{
      if (options.hostname!=='127.0.0.1' || options.port!==3001) throw Error('Wrong backend')
      return request({...options,port:${port}},cb)
    }
    syncBuiltinESMExports()
  `)
  const run = async (...args:string[])=>promisify(execFile)(process.execPath,['--import',preload,cli,...args],
    {cwd:dir,env:{PATH:dir,HOME:dir},timeout:15000})
  const health = JSON.parse((await run('health','--json')).stdout)
  assert.ok(!health.destinations && !health.links)
  assert.equal(lookups,0)
  assert.ok((await run('admin-url')).stdout.trim()==='http://localhost:3001/#admin/'+key)
  assert.ok((await run('admin-url','--port','80')).stdout.trim()==='http://localhost/#admin/'+key)
  const urls = (await run('urls')).stdout
  assert.ok(!urls.includes(key))
  assert.deepEqual(urls.trim().split('\n').slice(0,4),[dns,https,lan,ip])
  for (const [mode,origin] of [['',dns],['shared',dns],['https',https],['lan',lan],['vpn',dns],['ip',ip]]) {
    const result = await run('admin-url','--network',...(mode ? [mode] : []))
    assert.ok(result.stdout.trim()===origin+'/#admin/'+key)
    assert.equal(result.stderr,'')
  }
  enabled = false
  assert.ok((await run('admin-url','--network')).stdout.trim()===dns+'/#admin/'+key)
  shared = null
  assert.ok((await run('admin-url','--network')).stdout.trim()===lan+'/#admin/'+key)
  for (const mode of ['shared','https','vpn','ip','example.org']) {
    await assert.rejects(run('admin-url','--network',mode),(e:Error & {stdout?:string,stderr?:string})=>
      !e.stdout && !String(e.stderr).includes(key))
  }
})

test('health endpoint accepts only direct loopback requests with a local Host', async t => {
  const { port, key } = await fixture(t)
  function probe(headers: Record<string, string>, method = 'GET') {
    return new Promise<{ status?: number, body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/api/health', method, headers, agent: false }, res => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { body += chunk })
        res.on('error', reject)
        res.on('end', () => resolve({ status: res.statusCode, body }))
      })
      req.on('error', reject)
      req.end()
    })
  }
  const health = await probe({ Host: 'localhost:' + port })
  assert.equal(health.status, 200)
  assert.ok(!health.body.includes(key))
  assert.equal(JSON.parse(health.body).app, 'kickerboard')
  assert.equal((await probe({ Host: 'table-1.local' })).status, 403)
  assert.equal((await probe({ Host: 'localhost', 'X-Forwarded-For': '192.168.10.77' })).status, 403)
  assert.equal((await probe({}, 'POST')).status, 405)
})

test('local CLI reports health and public URLs, keeping admin keys out of requests and normal output', async t => {
  const { server, port, key } = await fixture(t)
  const dir = mkdtempSync(join(tmpdir(), 'Kickerboard CLI '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'data'))
  writeFileSync(join(dir, 'server.ts'), 'throw Error("CLI must not start this server")')
  writeFileSync(join(dir, 'data/admin.key'), key)
  writeFileSync(join(dir, '.env'), 'PORT=' + port + '\nBOT_KEY=fixture-private-token\n')
  const cli = join(import.meta.dirname, '..', 'scripts', 'kickerboard.mjs')
  let requests = 0, privateRequest = false
  server.prependListener('request', req => {
    requests++
    if (req.method !== 'GET' || req.url !== '/api/health' || req.headers.cookie || req.headers.authorization ||
        req.rawHeaders.some(value => value.includes(key) || value.includes('fixture-private-token')) ||
        req.headers['content-length'] || req.headers['transfer-encoding']) {
      privateRequest = true
    }
  })
  async function run(expected: number, ...args: string[]) {
    const result = await new Promise<{ code: number, stdout: string, stderr: string }>((resolve, reject) => {
      // Leave the event loop free to serve the CLI's loopback health request.
      execFile(process.execPath, [cli, '--dir', dir, ...args], {
        cwd: tmpdir(), env: { HOME: dir, PATH: dir }, timeout: 15_000,
      }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') return reject(error)
        resolve({ code: Number(error?.code ?? 0), stdout: stdout.trim(), stderr })
      })
    })
    assert.equal(result.code, expected)
    assert.ok(!privateRequest)
    assert.ok(!result.stderr.includes(key))
    assert.ok(!(result.stdout + result.stderr).includes('fixture-private-token'))
    if (args[0] !== 'admin-url' || expected !== 0) assert.ok(!result.stdout.includes(key))
    return result.stdout
  }
  const local = 'http://localhost:' + port
  const network = 'http://table-1.local:' + port
  const status = await run(0, 'status')
  assert.ok(status.includes(local) && status.includes(network) && status.includes('SQLite OK'))
  const health = JSON.parse(await run(0, 'health', '--json'))
  assert.equal(health.status, 'ok')
  assert.equal(health.database, 'ok')
  assert.equal(health.version, current)
  assert.ok(Number.isInteger(health.uptimeSeconds) && health.uptimeSeconds >= 0)
  assert.equal(health.origins[0], network)
  assert.deepEqual((await run(0, 'urls')).split(/\r?\n/), health.origins)
  assert.ok((await run(0, 'admin-url', '--network')) === network + '/#admin/' + key)
  assert.equal(requests, 4)

  await server[Symbol.asyncDispose]()
  assert.deepEqual(JSON.parse(await run(1, 'health', '--json')), { status: 'unavailable', port })
  await run(1, 'admin-url', '--network')
  assert.ok((await run(0, 'admin-url')) === local + '/#admin/' + key)
  assert.ok((await run(0, 'admin-url', '--port', '80')) === 'http://localhost/#admin/' + key)
})
