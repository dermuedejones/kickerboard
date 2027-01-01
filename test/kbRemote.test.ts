import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'

const linux = { skip: process.platform !== 'linux' }
const client = join(import.meta.dirname,'../scripts/kb-remote.mjs')

function fixture(t:TestContext) {
  const home = mkdtempSync(join(realpathSync(tmpdir()),'kb-remote-'))
  t.after(()=>rmSync(home,{force:true,recursive:true}))
  const app = join(home,"Table's $(touch unexpected) club")
  const bin = join(home,'bin')
  mkdirSync(bin)
  mkdirSync(join(app,'scripts'),{recursive:true})
  writeFileSync(join(app,'server.ts'),'throw Error("Server must not start")')
  writeFileSync(join(app,'package.json'),'{"name":"kickerboard"}')
  copyFileSync(join(dirname(client),'kickerboard.mjs'),join(app,'scripts/kickerboard.mjs'))
  mkdirSync(join(app,'data'))
  writeFileSync(join(app,'data/admin.key'),'x'.repeat(48))
  function mock(name:string,script:string) {
    writeFileSync(join(bin,name),'#!/bin/bash\nset -eu\n'+script+'\n',{mode:0o700})
  }
  mock('ssh',[
    'touch "$HOME/connected"',
    '[[ $# == 6 && $1 == -T && $2 == -o && $3 == ConnectTimeout=10 && $4 == -- && $5 == user@table.local ]]',
    'exec /bin/bash -c "$6"',
  ].join('\n'))
  mock('systemctl','[[ "$*" == "show --property=WorkingDirectory --value kickerboard.service" ]]\npwd')
  mock('sudo','echo "$*"')
  mock('journalctl','echo "$*"\necho "old: http://table.local/#admin/private-credential"')
  function run(...args:string[]) {
    const child = spawnSync(process.execPath,[client,...args],{
      cwd:home,env:{HOME:home,PATH:[bin,dirname(process.execPath),'/usr/bin','/bin'].join(':')},
      timeout:12000,encoding:'utf8',
    })
    assert.ifError(child.error)
    assert.ok(!existsSync(join(home,'unexpected')))
    return child
  }
  function ok(...args:string[]) {
    const child = run(...args)
    assert.equal(child.status,0,child.stderr)
    return child.stdout
  }
  return {app,home,run,ok,mock}
}

test('Remote setup saves only the address and folder, connects on demand and follows the active CLI',linux,t=>{
  const {app,home,run,ok} = fixture(t)
  ok('setup','user@table.local','--dir',app)
  assert.deepEqual(JSON.parse(readFileSync(join(home,'.config/kickerboard/remote.json'),'utf8')),{target:'user@table.local',dir:app})
  assert.ok(!existsSync(join(home,'connected')))
  assert.equal(ok('admin-url','--local','--port','80').trim(),'http://localhost/#admin/'+'x'.repeat(48))
  const id = 'd40e3b18-5c0b-41af-a945-893b3fc1b6c0'
  const active = join(app,'.kickerboard/versions',id,'scripts')
  mkdirSync(active,{recursive:true})
  writeFileSync(join(app,'.kickerboard/state.json'),JSON.stringify({active:id}))
  writeFileSync(join(active,'kickerboard.mjs'),'console.log(JSON.stringify(process.argv.slice(2)))')
  assert.deepEqual(JSON.parse(ok('health','--json')),['health','--dir',app,'--json'])
  assert.deepEqual(JSON.parse(ok('admin-url')),['admin-url','--dir',app,'--network'])
  assert.deepEqual(JSON.parse(ok('admin-url','--network')),['admin-url','--dir',app,'--network'])
  for (const mode of ['shared','https','lan','vpn','ip']) {
    assert.deepEqual(JSON.parse(ok('admin-url','--network',mode,'--port','3001')),
      ['admin-url','--dir',app,'--port','3001','--network',mode])
  }
  writeFileSync(join(active,'kickerboard.mjs'),'process.exitCode = 7')
  assert.equal(run('status').status,7)
  writeFileSync(join(app,'.kickerboard/state.json'),JSON.stringify({active:'../../outside'}))
  assert.match(run('status').stderr,/Invalid active version/)
})

test('Remote service controls check the app folder, target only Kickerboard and mask old admin links',linux,t=>{
  const {app,run,ok,mock} = fixture(t)
  ok('setup','user@table.local','--dir',app)
  for (const action of ['start','restart','stop']) {
    assert.match(ok(action),new RegExp('^systemctl '+action+' kickerboard[.]service\\n'))
  }
  for (const action of ['logs','follow']) {
    const output = ok(action)
    assert.match(output,/-u kickerboard\.service -n 80 --no-pager/)
    assert.equal(output.includes('-f'),action === 'follow')
    assert.doesNotMatch(output,/private-credential/)
  }
  mock('systemctl','echo /different/folder')
  const mismatch = run('restart')
  assert.equal(mismatch.status,1)
  assert.equal(mismatch.stdout,'')
  assert.match(mismatch.stderr,/do not match/)
})

test('Remote control rejects invalid commands and SSH targets without connecting',linux,t=>{
  const {home,run,ok} = fixture(t)
  ok('setup','user@table.local')
  for (const args of [
    ['setup','-bad'],['setup','user@host;'],['status','--target=-V'],
    ['urls','--dir','relative'],['shell'],['health','--port','0'],
    ['restart','extra'],['stop','--json'],['status','--local'],
    ['status','--network'],['admin-url','--network','--local'],['admin-url','--network','other.example.org'],
    ['admin-url','--network','shared;uname'],['setup','user@table.local','--network'],
  ]) assert.equal(run(...args).status,1)
  assert.ok(!existsSync(join(home,'connected')))
})
