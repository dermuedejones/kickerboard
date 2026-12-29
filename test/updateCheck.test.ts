import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createUpdateCheck } from '../src/updateCheck.ts'
import { current } from '../src/updates.ts'

const latest = (Number(current.split('.')[0]) + 1) + '.0.0'
const available = { enabled:true, latest, available:true }
const disabled = { enabled:false, latest:null, available:false }
const interval = 6 * 60 * 60 * 1000
function release() {
  const tag = 'v' + latest
  const url = 'https://github.com/dermuedejones/kickerboard/releases/download/' + tag + '/Kickerboard.zip'
  return Response.json({ tag_name:tag, draft:false, prerelease:false, assets:[
    { name:'Kickerboard.zip', state:'uploaded', size:10, digest:'sha256:' + '1'.repeat(64), browser_download_url:url }
  ] })
}

test('update checks are on demand, coalesced and cached across server starts for six hours', async t => {
  t.mock.timers.enable({ apis:['Date'], now:Date.now() })
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let count = 0
  const request = async () => ++count === 2 ? new Response('', { status:503 }) : release()
  const checks = createUpdateCheck(db,request)
  assert.deepEqual(await checks.read(false), { ...disabled, enabled:true })
  assert.equal(count,0)
  assert.deepEqual(await Promise.all([checks.read(true),checks.read(true)]), [available,available])
  const restarted = createUpdateCheck(db,request)
  t.mock.timers.tick(interval - 1)
  assert.deepEqual(await restarted.read(true),available)
  assert.equal(count,1)
  t.mock.timers.tick(1)
  // A temporary GitHub outage does not dismiss an existing notice or spam the API.
  assert.deepEqual(await restarted.read(true),available)
  assert.deepEqual(await restarted.read(true),available)
  assert.equal(count,2)
  restarted.set(false)
  t.mock.timers.tick(interval)
  const off = createUpdateCheck(db,request)
  assert.deepEqual(await off.read(true),disabled)
  assert.equal(count,2)
  off.set(true)
  assert.deepEqual(await off.read(true),available)
  assert.equal(count,3)
  db.prepare("UPDATE update_checks SET version='0.0.1'").run()
  assert.deepEqual(await createUpdateCheck(db,request).read(false), { ...disabled, enabled:true })
})

test('manual checks and disabling take priority over background requests', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const checks = createUpdateCheck(db,async () => release())
  const pending = checks.read(true)
  checks.set(false)
  assert.deepEqual(await pending,disabled)
  checks.set(true)
  const next = checks.read(true)
  checks.remember({ latest:current, available:false })
  assert.deepEqual(await next,{ enabled:true, latest:current, available:false })
  assert.deepEqual(await checks.read(true),await checks.read(false))
})
