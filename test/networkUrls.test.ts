import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { createServer } from '../server.ts'
import { httpHost, webOrigin } from '../src/networkUrls.ts'

test('network origins omit just the default port for each protocol', () => {
  const host = 'kickerboard.local'
  assert.equal(webOrigin('http', host, 80), 'http://kickerboard.local')
  assert.equal(webOrigin('https', host, 443), 'https://kickerboard.local')
  assert.equal(webOrigin('http', host, 443), 'http://kickerboard.local:443')
  assert.equal(webOrigin('https', host, 80), 'https://kickerboard.local:80')
  assert.equal(webOrigin('http', host, 3000), 'http://kickerboard.local:3000')
  assert.equal(webOrigin('https', '192.168.10.77', 3443), 'https://192.168.10.77:3443')
})

test('HTTP_HOST normalizes a custom hostname and rejects URL fragments or control characters', () => {
  assert.equal(httpHost(), undefined)
  assert.equal(httpHost('Table-2.LOCAL'), 'table-2.local')
  for (const host of ['http://kickerboard.local', 'host:80', 'host/path', 'user@host', 'host#x',
    'host?query', 'a..local', 'a\nb.local', 'host\r\nX-Test: value']) {
    assert.throws(() => httpHost(host))
  }
})

test('only the owner can read, change or reset the primary hostname at the current revision', async t => {
  const adminKey = crypto.randomUUID()
  const server = createServer({ database: ':memory:', demo: true, httpHostname: 'kickerboard.local', adminKey })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  function device() {
    let cookie = ''
    return async (path: string, body?: object) => {
      const response = await fetch(base + path, {
        method: body ? 'POST' : 'GET', headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie
      return response
    }
  }
  const owner = device(), delegate = device(), guest = device()
  assert.equal((await owner('auth/admin', { key: adminKey })).status, 200)
  const playerId = (await (await owner('state')).json()).players[0].id
  for (const [invite, redeem] of [['link', 'redeem'], ['admin-link', 'redeem-admin']]) {
    const { token } = await (await owner('auth/' + invite, { playerId })).json()
    assert.equal((await delegate('auth/' + redeem, { token })).status, 200)
  }
  assert.equal((await delegate('network')).status, 200)
  assert.equal((await guest('network')).status, 403)
  const path = 'network/settings'
  for (const other of [guest, delegate]) {
    assert.equal((await other(path)).status, 403)
    assert.equal((await other(path, { hostname: 'other.local', revision: 0 })).status, 403)
  }
  for (const hostname of ['http://name.local', 'name.local:80', 'localhost', '127.0.0.1', '127.1', '0.0.0.0']) {
    assert.equal((await owner(path, { hostname, revision: 0 })).status, 400, hostname)
  }
  assert.equal((await owner(path, { hostname: 'Table-2.LOCAL', revision: 0 })).status, 200)
  assert.equal((await owner(path, { hostname: 'old.local', revision: 0 })).status, 409)
  assert.equal((await (await owner(path)).json()).hostname, 'table-2.local')
  const sharing = async () => (await (await delegate('network')).json()).preferredOrigin
  assert.equal(await sharing(), 'http://table-2.local:' + address.port)
  const reset = await owner(path, { hostname: '', revision: 1 })
  assert.equal(reset.status, 200)
  const settings = await reset.json()
  assert.equal(settings.hostname, '')
  assert.equal(settings.revision, 2)
  assert.equal(await sharing(), 'http://kickerboard.local:' + address.port)
})

test('startup and admin sharing prefer the saved hostname over HTTP_HOST after restart', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'kickerboard-network-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, '.env'), 'PORT=0\nHTTP_HOST=kickerboard.local\n')

  for (const [revision, host] of ['kickerboard.local', 'table-1.local'].entries()) {
    const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'server.ts')], {
      cwd, env: { HOME: cwd, DEMO: '0' }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000,
    })
    const closed = once(child, 'close')
    try {
      // Only collect public origins. Never include the private startup line in diagnostics.
      const printed: string[] = []
      let port = 0
      for await (const line of createInterface({ input: child.stdout })) {
        const shared = line.match(/http:\/\/[\w.-]+:\d+$/)
        if (shared && !shared[0].includes('localhost')) printed.push(shared[0])
        const admin = line.match(/http:\/\/localhost:(\d+)\/#admin\//)
        if (admin) {
          port = Number(admin[1])
          break
        }
      }
      assert.ok(port > 0, 'Expected a private localhost URL with the actual listening port')
      assert.equal(printed[0], 'http://' + host + ':' + port)

      const base = 'http://127.0.0.1:' + port + '/api/'
      const key = readFileSync(join(cwd, 'data', 'admin.key'), 'utf8').trim()
      const login = await fetch(base + 'auth/admin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      })
      assert.equal(login.status, 200)
      const cookie = login.headers.getSetCookie()[0].split(';')[0]
      const headers = { cookie, 'Content-Type': 'application/json' }
      const response = await fetch(base + 'network', { headers })
      assert.equal(response.status, 200)
      const { origins, preferredOrigin } = await response.json()
      assert.equal(preferredOrigin, printed[0])
      assert.equal(origins[0], printed[0])
      assert.ok(origins.includes('http://kickerboard.local:' + port))
      for (const net of Object.values(networkInterfaces()).flat()) {
        if (net?.family === 'IPv4' && !net.internal) assert.ok(origins.includes('http://' + net.address + ':' + port))
      }

      const url = base + 'network/settings'
      const settings = await (await fetch(url, { headers })).json()
      assert.equal(settings.hostname, revision ? host : '')
      assert.equal(settings.revision, revision)
      assert.equal(settings.automaticOrigin, 'http://kickerboard.local:' + port)
      if (revision === 0) {
        const body = JSON.stringify({ hostname: 'table-1.local', revision })
        assert.equal((await fetch(url, { method: 'POST', headers, body })).status, 200)
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill()
      await closed
    }
  }
})
