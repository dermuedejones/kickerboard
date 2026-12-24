import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test, { type TestContext } from 'node:test'
import { createCamera } from '../src/camera.ts'
import type { Tournament } from '../src/types.ts'

const jpeg = readFileSync(new URL('../public/images/anna.jpg', import.meta.url))
const sample: Tournament = {
  id: 'one', name: 'Spielabend', players: ['A', 'B'], date: '2026-03-16', kind: 'day', finished: false, rounds: [],
}

async function setup(t: TestContext) {
  const state = { tournaments: [{ ...sample }, { ...sample, id: 'two' }] }
  const camera = createCamera()
  const server = createServer((req, res) =>
    camera(req.url!, req, res, state, { admin: req.headers.authorization === 'admin' }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/api/camera/'
  const call = (method: string, key = '', body?: Buffer, id = 'one', admin = true) => fetch(url + id, {
    method,
    headers: {
      authorization: admin ? 'admin' : '',
      'x-camera-key': key,
      'content-type': body ? 'image/jpeg' : 'text/plain',
    },
    body: body && new Uint8Array(body),
  })
  return { call, state, url }
}

test('only admins broadcast, viewers receive the latest JPEG solely for its tournament', async t => {
  const { call, url, state } = await setup(t)
  assert.equal((await fetch(url + 'absent')).status, 404)
  assert.equal((await fetch(url + 'one')).status, 204)
  assert.equal((await call('PUT', '', undefined, 'one', false)).status, 403)
  const { key } = await (await call('PUT')).json()
  assert.ok(key)
  assert.equal((await call('POST', key, jpeg, 'one', false)).status, 403)
  assert.equal((await call('POST', key, jpeg)).status, 204)
  assert.equal((await fetch(url + 'two')).status, 204)
  const first = await fetch(url + 'one')
  assert.equal(first.headers.get('cache-control'), 'no-store')
  assert.equal(first.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), jpeg)
  const headers = { 'If-None-Match': first.headers.get('etag')! }
  assert.equal((await fetch(url + 'one', { headers })).status, 304)
  assert.equal((await call('POST', key, jpeg)).status, 204)
  assert.equal((await fetch(url + 'one', { headers })).status, 200)
  state.tournaments[0].finished = true
  assert.equal((await fetch(url + 'one')).status, 404)
  state.tournaments[0].finished = false
  assert.equal((await fetch(url + 'one')).status, 204)
})

test('rejects concurrent publishers and invalid frames, stops cleanly even with stale clients', async t => {
  const { call } = await setup(t)
  const { key } = await (await call('PUT')).json()
  assert.equal((await call('PUT')).status, 409)
  assert.equal((await call('POST', 'wrong', jpeg)).status, 409)
  assert.equal((await call('POST', key)).status, 415)
  assert.equal((await call('POST', key, Buffer.from('not JPEG'))).status, 400)
  assert.equal((await call('POST', key, Buffer.alloc(400_000))).status, 413)
  assert.equal((await call('GET')).status, 204)
  assert.equal((await call('POST', key, jpeg)).status, 204)
  assert.equal((await call('DELETE', key, undefined, 'one', false)).status, 403)
  assert.equal((await call('DELETE', 'wrong')).status, 204)
  assert.equal((await call('GET')).status, 200)
  assert.equal((await call('DELETE', key)).status, 204)
  assert.equal((await call('GET')).status, 204)
  assert.equal((await call('POST', key, jpeg)).status, 409)
})

test('a disconnected publisher loses its feed and lease after six seconds', async t => {
  const { call } = await setup(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { key } = await (await call('PUT')).json()
  assert.equal((await call('POST', key, jpeg)).status, 204)
  t.mock.timers.tick(6_001)
  assert.equal((await call('GET')).status, 204)
  assert.equal((await call('POST', key, jpeg)).status, 409)
  assert.equal((await call('PUT')).status, 200)
})
