// Test the actual ZIP in a clean location, away from development dependencies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const archive = join(root, 'Kickerboard.zip')
const files = execFileSync('unzip', ['-Z1', archive], {encoding:'utf8'}).trim().split('\n')
const privateFile = /(^|\/)(?:\.|data\/|scratch\/)|\.(?:sqlite(?:-.*)?|key|pem|pfx|p12|crt|cer)$/i
for (const name of files) {
  assert.ok(name.startsWith('Kickerboard/') && !name.includes('\\') && !privateFile.test(name),
    'Unexpected entry in release ZIP: ' + name)
}
assert.equal(files.length, new Set(files.map(name=>name.toLowerCase())).size, 'Duplicate file name on Windows')
const temp = mkdtempSync(join(tmpdir(), 'kickerboard-check-'))
try {
  execFileSync('unzip', ['-q', archive, '-d', temp])
  const dir = join(temp, 'Kickerboard')
  const {name,version} = JSON.parse(readFileSync(join(dir,'package.json'),'utf8'))
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'release.json'),'utf8')), {name, version, format:1})
  const {extractRelease} = await import(pathToFileURL(join(dir,'src/releaseArchive.ts')).href)
  const second = mkdtempSync(join(temp,'extract-'))
  extractRelease(readFileSync(archive), second, version)
  assert.deepEqual(readFileSync(join(second,'server.ts')),readFileSync(join(dir,'server.ts')))
  for (const file of ['Start.cmd','Start.ps1','Start.sh','dist/index.html','dist/mark.svg','README.md','server.ts']) {
    assert.ok(statSync(join(dir,file)).size > 0, 'Missing or empty file: '+file)
  }
  for (const file of ['package.json','LICENSE','src/CHANGELOG.md','scripts/install-systemd.sh','scripts/setup-avahi.sh','scripts/init-kb.sh','scripts/kickerboard.mjs','scripts/kb-remote.mjs','public/THIRD_PARTY_LICENSES.txt']) {
    const expected = readFileSync(join(root,file))
    assert.deepEqual(readFileSync(join(dir,file)), expected)
    assert.deepEqual(readFileSync(join(second,file)), expected)
  }
  const remoteHelp = execFileSync(process.execPath,[join(second,'scripts/kb-remote.mjs'),'--help'],{encoding:'utf8'})
  assert.match(remoteHelp,/kb-remote.mjs setup/)
  if (process.platform === 'linux' && process.getuid() !== 0 && process.geteuid() !== 0) {
    // Keep the installed shortcut and shell configuration isolated from the real login.
    const home = mkdtempSync(join(temp,'test home-'))
    const bin = join(home,'.local','bin')
    const env = { HOME:home, TMPDIR:home, PATH:[home,bin,dirname(process.execPath),'/usr/bin','/bin'].join(':') }
    const options = { cwd:home, env, encoding:'utf8', timeout:15_000 }
    writeFileSync(join(home,'sudo'), '#!/bin/sh\ntouch "$HOME/unexpected-sudo"\nexit 1\n', {mode:0o700})
    writeFileSync(join(home,'.bashrc'), '# keep this file\n')
    execFileSync('bash', [join(dir,'scripts/init-kb.sh'),'--install','--dir',dir], options)
    const help = execFileSync(join(bin,'kb'), ['--help'], options)
    assert.match(help, /\bstatus\b/)
    assert.match(help, /\badmin-url\b/)
    assert.equal(readFileSync(join(home,'.bashrc'),'utf8'), '# keep this file\n')
    assert.deepEqual(readdirSync(home).sort(), ['.bashrc','.local','sudo'])
  }
  const {createServer} = await import(pathToFileURL(join(dir,'server.ts')).href)
  const server = createServer({database:':memory:', root:join(dir,'dist'), demo:false})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    const url = 'http://127.0.0.1:'+server.address().port
    const index = await (await fetch(url)).text()
    assert.match(index, /Kickerboard/)
    const script = index.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
    assert.ok(script && (await fetch(url+script)).ok, 'Missing browser bundle')
    const worklet = files.find(file=>/^Kickerboard\/dist\/assets\/microphone-worklet-[^/]+\.js$/.test(file))
    assert.ok(worklet, 'Missing microphone encoder')
    const encoder = await fetch(url+'/'+worklet.slice('Kickerboard/dist/'.length))
    assert.equal(encoder.status,200)
    assert.match(encoder.headers.get('content-type'),/javascript/)
    assert.match(await encoder.text(),/registerProcessor/)
    for (const cue of ['intro','goal','win']) {
      const file = 'sounds/'+cue+'.mp3'
      const sound = await fetch(url+'/'+file)
      assert.equal(sound.status,200)
      assert.match(sound.headers.get('content-type'),/^audio\/mpeg\b/)
      const bytes = Buffer.from(await sound.arrayBuffer())
      assert.ok(bytes.length>1000,'Truncated sound: '+file)
      assert.deepEqual(bytes,readFileSync(join(root,'public',file)))
    }
    const notices = await fetch(url+'/THIRD_PARTY_LICENSES.txt')
    assert.equal(await notices.text(),readFileSync(join(root,'public/THIRD_PARTY_LICENSES.txt'),'utf8'))
    assert.equal((await fetch(url+'/api/updates')).status,403)
    assert.deepEqual((await (await fetch(url+'/api/state')).json()).tournaments,[])
  } finally {
    await new Promise(resolve=>server.close(resolve))
  }
  console.log('Kickerboard.zip passed standalone startup and content checks.')
} finally {
  rmSync(temp,{recursive:true,force:true})
}
