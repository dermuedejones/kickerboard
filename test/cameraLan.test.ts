import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import test from 'node:test'
import { createServer } from '../server.ts'
import { demoId } from '../src/seed.ts'
import { directCameraRequest } from '../src/networkAccess.ts'

test('LAN camera checks the socket, trusted name, origin and actual HTTP port', () => {
  function allowed(peer:string, host='kickerboard.local', local='192.168.2.6', extra={}) {
    const req = {
      socket:{remoteAddress:peer,localAddress:local,localPort:80},
      headers:{host,origin:'http://'+host.toLowerCase(),...extra},
    } as IncomingMessage
    return directCameraRequest(req, name => name==='kickerboard.local')
  }
  for (const peer of ['192.168.2.18','10.1.1.3','172.16.0.40','::ffff:192.168.2.18']) {
    assert.ok(allowed(peer,'KickerBoard.local'))
    assert.ok(allowed(peer,'192.168.2.6'))
    assert.ok(!allowed(peer,'192.168.2.7'))
    assert.ok(!allowed(peer,'kickerboard.local:3000'))
    assert.ok(!allowed(peer,'another.local'))
    assert.ok(!allowed(peer,'localhost'))
    assert.ok(!allowed(peer,'kickerboard.local','203.0.113.8'))
    assert.ok(!allowed(peer,undefined,undefined,{via:'proxy'}))
  }
  for (const peer of ['203.0.113.22','172.32.0.1','::ffff:198.51.100.11','127.0.0.1']) assert.ok(!allowed(peer))
})

test('direct LAN owner controls host video while private previews, microphones and health stay protected', async t => {
  const adminKey = crypto.randomUUID()
  const jpeg = readFileSync(new URL('../public/images/anna.jpg', import.meta.url))
  const camera = { id: 'usb', name: 'Table' }
  let scans = 0, stops = 0, recordings = 0
  const server = createServer({
    database: ':memory:', demo: true, adminKey,
    cameraSource: {
      async list() { scans++; return [camera] },
      capture(device, frame) {
        assert.equal(device, camera)
        queueMicrotask(() => frame(jpeg))
        return () => { stops++ }
      },
      async microphones() { return [{ id: 'mic', name: 'Room' }] },
      record() { recordings++; return () => {} },
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const { port } = address

  // Only the HTTP authority varies. No DNS queries or external connections.
  function device() {
    let cookie = ''
    return async (path: string, body?: object, headers: Record<string, string> = {}) => {
      const host = headers.host ?? 'kickerboard.local:' + port
      const req = request({
        host: '127.0.0.1', port, path: '/api/' + path, method: body ? 'POST' : 'GET',
        headers: { host, origin: 'http://' + host, cookie, 'content-type': 'application/json', ...headers },
      })
      req.end(JSON.stringify(body))
      const [res] = await once(req, 'response') as [IncomingMessage]
      cookie = res.headers['set-cookie']?.[0]?.split(';')[0] ?? cookie
      const chunks: Buffer[] = []
      for await (const chunk of res) chunks.push(chunk)
      const bytes = Buffer.concat(chunks)
      return { status: res.statusCode, bytes, json: () => JSON.parse(bytes.toString()) }
    }
  }
  const owner = device(), delegate = device(), guest = device()
  const local = { host: 'localhost:' + port }
  const forwarded = { 'x-forwarded-for': '192.168.1.25' }
  const foreign = { host: 'example.org:' + port }
  const video = 'camera/' + demoId
  const control = video + '/host'
  assert.equal((await owner('auth/admin', { key: adminKey })).status, 200)
  const playerId = (await owner('state')).json().players[0].id
  for (const [invite, redeem] of [['link', 'redeem'], ['admin-link', 'redeem-admin']]) {
    const { token } = (await owner('auth/' + invite, { playerId })).json()
    assert.equal((await delegate('auth/' + redeem, { token })).status, 200)
  }
  assert.equal((await delegate('network')).status, 200)
  assert.equal((await owner('health')).status, 403)
  assert.equal((await owner('health', undefined, local)).status, 200)

  for (const other of [delegate, guest]) {
    assert.equal((await other(control, { action: 'list' })).status, 403)
  }
  for (const headers of [forwarded, foreign, { origin: 'https://kickerboard.local:' + port }]) {
    assert.equal((await owner(control, { action: 'list' }, headers)).status, 403)
  }
  assert.equal(scans, 0)
  const permissions = (await owner(control)).json()
  assert.equal(permissions.allowed, true)
  assert.equal(permissions.videoOnly, true)
  assert.deepEqual((await owner(control, { action: 'list' })).json().devices, [camera])
  assert.equal((await owner(control, { action: 'preview', id: camera.id })).status, 200)
  assert.equal((await owner(control)).json().phase, 'preview')
  assert.equal((await delegate(control)).json().phase, 'off')
  assert.deepEqual((await owner(video)).bytes, jpeg)
  assert.equal((await owner(video + '?public=1')).status, 204)
  for (const other of [delegate, guest]) {
    assert.equal((await other(video)).status, 204)
    assert.equal((await other(control, { action: 'publish' })).status, 403)
  }
  for (const headers of [forwarded, foreign]) {
    assert.equal((await owner(video, undefined, headers)).status, 204)
    assert.equal((await owner(control, { action: 'publish' }, headers)).status, 403)
  }
  assert.equal((await owner(control, { action: 'publish' })).status, 200)
  assert.deepEqual((await guest(video)).bytes, jpeg)

  // Even a valid selection obtained on localhost must not enable recording over LAN.
  assert.equal((await owner(control, { action: 'microphones' })).status, 403)
  const { id } = (await owner(control, { action: 'microphones' }, local)).json().devices[0]
  assert.ok(id)
  assert.equal((await owner(control, { action: 'mic-on', id })).status, 403)
  assert.equal(recordings, 0)
  assert.equal((await delegate(control, { action: 'stop' })).status, 403)
  assert.equal((await owner(control, { action: 'stop' })).status, 200)
  assert.equal(stops, 1)
  assert.equal((await guest(video)).status, 204)
})
