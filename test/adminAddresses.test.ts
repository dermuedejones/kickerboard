import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { localHttps } from '../src/localHttps.ts'
import { createNetworkSettings } from '../src/networkStore.ts'

test('Owner QR adds only active, certificate-covered IPs and leaves invitation addresses alone', t => {
  const dir = mkdtempSync(join(os.tmpdir(), 'kickerboard-qr-'))
  const db = new DatabaseSync(':memory:')
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    db.close()
    rmSync(dir, {recursive:true,force:true})
  })
  const host = 'table.local', active = '192.168.10.20'
  const tls = localHttps({args:[],env:{HTTPS_HOST:host},dir,addresses:[active,'192.168.10.21']})
  t.mock.method(os,'networkInterfaces',() => ({
    wlan0:[active,'192.168.10.22'].map(address => ({address,family:'IPv4',internal:false})),
  }))
  syncBuiltinESMExports()
  const settings = createNetworkSettings(db,tls)
  const {sharing,adminSharing} = settings.info(443)
  assert.deepEqual(sharing,{origins:['https://'+host]})
  assert.deepEqual(adminSharing,{
    preferredOrigin:'https://'+host,
    origins:['https://'+host,'https://'+active],
  })
  settings.update({hostname:active,revision:0})
  assert.deepEqual(settings.info(3443).adminSharing.origins,['https://'+active+':3443','https://'+host+':3443'])
})
