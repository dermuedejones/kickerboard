// Exercise the packaged launcher and actual process restarts. The test preload
// replaces only the two GitHub requests. It is never loaded by the shipped app.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const zip = resolve(import.meta.dirname,'../Kickerboard.zip')
const tmp = mkdtempSync(join(tmpdir(),'Kickerboard installation '))
const base = join(tmp,'Kickerboard')
const data = join(base,'data')
const config = join(base,'.env')
const key = join(data,'admin.key')
const ca = join(data,'https','Kickerboard-CA.crt')
const preload = join(tmp,'fixture.mjs')
const candidate = join(tmp,'candidate')
const fixture = join(candidate,'Kickerboard')
const text = path => readFileSync(path,'utf8')
const slot = createServer()
slot.listen(0,'127.0.0.1')
await once(slot,'listening')
const port = slot.address().port
await new Promise(r=>slot.close(r))
const env = { ...process.env, DEMO:'1', NODE_USE_ENV_PROXY:'0' }
for (const name of ['PORT','HTTPS','HTTPS_KEY','HTTPS_CERT','HTTPS_HOST','KICKERBOARD_WORKER']) delete env[name]
let server, cookie, crashed = false
function start() {
  crashed = false
  server = spawn(process.execPath,['--import',pathToFileURL(preload).href,'server.ts','--https'],{
    cwd:base, env, stdio:['ignore','ignore','pipe'],
  })
  server.stderr.on('data',chunk=>{
    const line = chunk.toString()
    if (!/INTENTIONAL|ExperimentalWarning|trace-warnings|Update nicht abgeschlossen|Sicherung fehlgeschlagen|Update abgebrochen|BackupError/.test(line)) console.error(line)
  })
  server.once('exit',()=>{ crashed = true })
}
async function stop() {
  if (!server || crashed) return
  const exit = once(server,'exit')
  server.kill('SIGTERM')
  await exit
}
function api(path,body) {
  return new Promise((resolve,reject)=>{
    const req = request({
      host:'127.0.0.1',port,path,ca:readFileSync(ca),agent:false,
      method:body ? 'POST' : 'GET',headers:{'Content-Type':'application/json',cookie:cookie || ''},
    },res=>{
      const result = []
      res.on('data',chunk=>result.push(chunk))
      res.on('error',reject)
      res.on('end',()=>resolve({status:res.statusCode,data:Buffer.concat(result).toString(),headers:res.headers}))
    })
    req.setTimeout(8000,()=>req.destroy(new Error('timeout')))
    req.on('error',reject)
    req.end(body ? JSON.stringify(body) : undefined)
  })
}
async function waitFor(path,predicate) {
  const end = Date.now()+60000
  while (Date.now() < end) {
    if (crashed) throw new Error('Launcher stopped unexpectedly')
    try {
      const res = await api(path)
      if (res.status===200 && predicate(res.data)) return JSON.parse(res.data)
    } catch (e) {
      if (!['ENOENT','ECONNREFUSED','ECONNRESET','EPIPE'].includes(e.code)) throw e
    }
    await sleep(200)
  }
  throw new Error('Timeout waiting for '+path)
}
const status = (phase,target) => waitFor('/api/updates/status',value=>{
  const s = JSON.parse(value)
  return s.phase===phase && s.target===target
})
function prepare(version,fail=false) {
  // Start each fixture from the same real, fully packaged GitHub layout.
  for (const name of ['package.json','release.json']) {
    const file = join(fixture,name)
    writeFileSync(file,JSON.stringify({...JSON.parse(text(file)),version}))
  }
  writeFileSync(join(fixture,'dist','version.json'),JSON.stringify({version}))
  if (fail) writeFileSync(join(fixture,'server.ts'),`
    import { writeFileSync } from 'node:fs'
    writeFileSync('data/kicker.sqlite','INTENTIONAL')
    writeFileSync('.env','INTENTIONAL')
    throw new Error('INTENTIONAL')
  `)
  execFileSync('zip',['-q','-X','-r',version+'.zip','Kickerboard'],{cwd:candidate})
  writeFileSync(join(tmp,'target'),version)
}
async function install(target) {
  const check = JSON.parse((await api('/api/updates')).data)
  assert.ok(check.installable && check.available && check.latest===target)
  const response = await api('/api/updates/install',{confirm:true,version:target})
  assert.equal(response.status,202,response.data)
  assert.equal(JSON.parse(response.data).version,target)
}
try {
  mkdirSync(candidate)
  for (const cwd of [tmp,candidate]) execFileSync('unzip',['-q',zip],{cwd})
  const original = JSON.parse(text(join(base,'package.json'))).version
  const [major,minor,patch] = original.split('.').map(Number)
  const newer = n => [major,minor,patch+n].join('.')
  const configText = 'PORT='+port+'\n# private settings\n'
  writeFileSync(config,configText)
  writeFileSync(preload,`
    import { existsSync, readFileSync } from 'node:fs'
    import { createHash } from 'node:crypto'
    import { setTimeout as sleep } from 'node:timers/promises'
    globalThis.fetch = async url=>{
      const version=readFileSync(new URL('./target',import.meta.url),'utf8')
      const zip=readFileSync(new URL('./candidate/'+version+'.zip',import.meta.url))
      const download='https://github.com/dermuedejones/kickerboard/releases/download/v'+version+'/Kickerboard.zip'
      if(url===download){
        const until=Date.now()+15000
        while (!existsSync(new URL('./resume',import.meta.url)) && Date.now()<until) await sleep(100)
        return new Response(zip)
      }
      if(url!=='https://api.github.com/repos/dermuedejones/kickerboard/releases/latest') throw Error('Unexpected request')
      return Response.json({tag_name:'v'+version,draft:false,prerelease:false,assets:[{
        name:'Kickerboard.zip',state:'uploaded',size:zip.length,browser_download_url:download,
        digest:'sha256:'+createHash('sha256').update(zip).digest('hex'),
      }]})
    }
  `)
  start()
  const state = await waitFor('/api/state',()=>true)
  const adminKey = text(key)
  const trusted = text(ca)
  const user = await api('/api/auth/admin',{key:adminKey})
  assert.equal(user.status,200)
  cookie = user.headers['set-cookie'][0].split(';')[0]
  assert.equal((await status('ready')).current,original)
  // Profile grants live outside the public state and must also survive rollback.
  const grant = {playerId:state.players[0].id,permissions:['printOwnCertificate','scoreGames']}
  const readGrants = async () => JSON.parse((await api('/api/session')).data).session.permissionGrants
  assert.equal(await readGrants(),undefined)
  assert.equal((await api('/api/auth/permissions',{...grant,previous:[]})).status,200)
  assert.deepEqual(await readGrants(),[grant])
  const files = readdirSync(base)
  prepare(newer(1))
  const installing = install(newer(1))
  await status('preparing',newer(1))
  assert.equal((await api('/api/updates/install',{confirm:true,version:newer(1)})).status,409)
  writeFileSync(join(tmp,'resume'),'ok')
  await installing
  const updated = await status('updated',newer(1))
  assert.equal(updated.current,newer(1))
  assert.match(updated.backup,/^backups\//)
  const backup = join(base,updated.backup)
  assert.equal(text(join(backup,'.env')),configText)
  assert.equal(text(join(backup,'data','admin.key')),adminKey)
  assert.ok(existsSync(join(backup,'data','kicker.sqlite')))
  assert.equal((await api('/'+updated.backup+'/data/admin.key')).status,404)
  assert.equal((await api('/.kickerboard/state.json')).status,404)
  assert.deepEqual(readdirSync(base).filter(x=>x!=='backups'),files)
  assert.deepEqual(JSON.parse((await api('/version.json')).data),{version:newer(1)})
  assert.equal(text(ca),trusted)
  assert.equal(text(key),adminKey)
  assert.deepEqual(JSON.parse((await api('/api/state')).data),state)
  await stop()
  start()
  assert.equal((await status('updated',newer(1))).current,newer(1))
  assert.deepEqual(await readGrants(),[grant])
  // A failed backup must restart the unchanged application without running the candidate.
  prepare(newer(2),true)
  mkdirSync(join(base,'backups-disabled'))
  renameSync(join(base,'backups'),join(base,'backups-disabled','original'))
  writeFileSync(join(base,'backups'),'blocked')
  await install(newer(2))
  assert.equal((await status('failed',newer(2))).current,newer(1))
  assert.deepEqual(JSON.parse((await api('/api/state')).data),state)
  renameSync(join(base,'backups'),join(base,'backups-disabled','blocked'))
  renameSync(join(base,'backups-disabled','original'),join(base,'backups'))
  // The next candidate deliberately corrupts its test data before startup fails.
  await install(newer(2))
  const rolled = await status('rollback',newer(2))
  assert.equal(rolled.current,newer(1))
  assert.notEqual(rolled.backup,updated.backup)
  assert.equal(text(config),configText)
  assert.equal(text(key),adminKey)
  assert.equal(text(ca),trusted)
  assert.deepEqual(JSON.parse((await api('/api/state')).data),state)
  assert.equal(readdirSync(join(base,'backups')).length,2)
  // Simulate an interrupted launch with a persisted trial marker. Recovery
  // must happen before the old application can open a partially migrated DB.
  await stop()
  const marker = join(base,'.kickerboard','state.json')
  writeFileSync(marker,JSON.stringify({...JSON.parse(text(marker)),phase:'restarting'}))
  writeFileSync(join(data,'kicker.sqlite'),'interrupted migration')
  start()
  assert.equal((await status('rollback',newer(2))).current,newer(1))
  assert.deepEqual(JSON.parse((await api('/api/state')).data),state)
  assert.deepEqual(await readGrants(),[grant])
  console.log('Packaged update, HTTPS restart, persistence, failed backup and rollback checks passed.')
} finally {
  await stop()
  rmSync(tmp,{recursive:true,force:true})
}
