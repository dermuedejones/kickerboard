import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test from 'node:test'
import { createServer } from '../server.ts'
import { seed } from '../src/seed.ts'
import { getUpdate } from '../src/updates.ts'

const current = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const latest = Number(current.split('.')[0]) + 1 + '.0.0'
const api = 'https://api.github.com/repos/dermuedejones/kickerboard/releases/latest'
const base = 'https://github.com/dermuedejones/kickerboard/releases/download/v'
const storage = 'https://release-assets.githubusercontent.com/github-production-release-asset/42/archive?sig=temporary'
const zip = Buffer.from('PK\x03\x04Kickerboard')
const hash = createHash('sha256').update(zip).digest('hex')

function release(version = latest) {
  const file = {
    name: 'Kickerboard.zip', state: 'uploaded', size: zip.length,
    browser_download_url: base + version + '/Kickerboard.zip', digest: 'sha256:' + hash,
  }
  return { tag_name: 'v' + version, draft: false, prerelease: false, assets: [file] }
}

function mock(...replies: Response[]) {
  const calls: Request[] = []
  const request: typeof fetch = async (input, init) => {
    calls.push(new Request(input, init))
    return replies.shift() ?? new Response(null, { status: 500 })
  }
  return { request, calls }
}

test('only the primary owner can manually check and download an attachment, with no credential forwarding', async t => {
  const { calls, request } = mock(Response.json(release()), Response.json(release()), Response.json(release()),
    Response.redirect(storage), new Response(zip))
  const adminKey = 'test-key'
  const server = createServer({ database: ':memory:', demo: true, adminKey, updateFetch: request })
  t.after(() => { server.close() })
  // Dispatch the real HTTP handler in memory, without listening on a port.
  function device() {
    let cookie = ''
    return async (url: string, input?: object, expected = 200) => {
      const req = new IncomingMessage(new Socket())
      req.method = input ? 'POST' : 'GET'
      req.url = '/api/' + url
      req.headers = { cookie, authorization: 'private', 'content-type': 'application/json' }
      if (input) req.push(Buffer.from(JSON.stringify(input)))
      req.push(null)
      const res = new ServerResponse(req)
      const body = await new Promise<Buffer>(resolve => {
        res.end = ((data: string | Buffer) => { resolve(Buffer.from(data)); return res }) as typeof res.end
        server.emit('request', req, res)
      })
      assert.equal(res.statusCode, expected, url + ': ' + body.toString())
      cookie = String(res.getHeader('Set-Cookie') || '').split(';')[0] || cookie
      if (expected >= 400) assert.ok(JSON.parse(body.toString()).error)
      return { res, body, json: () => JSON.parse(body.toString()) }
    }
  }
  const owner = device(), guest = device(), player = device()
  await owner('auth/admin', { key: adminKey })
  const target = { playerId: seed().players[0].id }
  await player('auth/redeem', (await owner('auth/link', target)).json())
  const download = 'updates/download?version=' + latest
  for (const visit of [guest, player]) {
    await visit('updates/polling?check=1', undefined, 403)
    await visit('updates/polling', {enabled:false}, 403)
    await visit('updates', undefined, 403)
    await visit(download, undefined, 403)
    await visit('updates/install', {version:latest,confirm:true}, 403)
    await visit('updates/status', undefined, 403)
  }
  await player('auth/redeem-admin', (await owner('auth/admin-link', target)).json())
  assert.equal((await player('session')).json().session.admin, true)
  await player('updates/polling?check=1', undefined, 403)
  await player('updates/polling', {enabled:true}, 403)
  await player('updates', undefined, 403)
  await player(download, undefined, 403)
  await player('updates/install', {version:latest,confirm:true}, 403)
  await player('updates/status', undefined, 403)
  await owner('updates/install', undefined, 405)
  await owner('updates/status', {}, 405)
  // An embedded server and a source checkout have no supervisor to restart.
  await owner('updates/install', {version:latest,confirm:true}, 409)
  await owner('updates', {}, 405)
  for (const query of ['', '?version=v1.2.3', '?version=1.2.3&version=1.2.4', '?version=../bad']) {
    await owner('updates/download' + query, undefined, 400)
  }
  await owner('updates/polling', {enabled:'yes'}, 400)
  assert.deepEqual((await owner('updates/polling')).json(), { enabled:true, latest:null, available:false })
  assert.equal(calls.length, 0)
  assert.deepEqual((await owner('updates/polling?check=1')).json(), { enabled:true, latest, available:true })
  await owner('updates/polling?check=1')
  assert.equal(calls.length, 1)
  assert.deepEqual((await owner('updates/polling', {enabled:false})).json(), { enabled:false, latest:null, available:false })
  await owner('updates/polling?check=1')
  assert.equal(calls.length, 1)
  assert.deepEqual((await owner('updates')).json(), { current, latest, available: true })
  assert.deepEqual((await owner('updates/polling?check=1')).json(), { enabled:false, latest, available:true })
  const { res, body } = await owner(download)
  assert.equal(res.getHeader('Content-Type'), 'application/zip')
  assert.equal(res.getHeader('Content-Disposition'), 'attachment; filename="Kickerboard.zip"')
  assert.deepEqual(body, zip)
  assert.deepEqual(calls.map(c => c.url), [api, api, api, base + latest + '/Kickerboard.zip', storage])
  for (const call of calls) {
    assert.equal(call.credentials, 'omit')
    assert.equal(call.redirect, 'manual')
    assert.equal(call.headers.has('cookie') || call.headers.has('authorization'), false)
  }
})

test('no release, same version, numeric comparison and stale or older download requests', async () => {
  assert.deepEqual(await getUpdate(undefined, mock(new Response(null, { status: 404 })).request),
    { current, latest: null, available: false })
  const same = mock(Response.json(release(current)), Response.json(release(current)), new Response(zip))
  assert.deepEqual(await getUpdate(undefined, same.request), { current, latest: current, available: false })
  assert.deepEqual(await getUpdate(current, same.request), zip)
  const next = current.split('.').map(Number)
  next[1] += 10
  const newer = next.join('.')
  assert.deepEqual(await getUpdate(undefined, mock(Response.json(release(newer))).request),
    { current, latest: newer, available: true })
  for (const [requested, published] of [[current, latest], ['0.0.0', '0.0.0']]) {
    const { request, calls } = mock(Response.json(release(published)))
    await assert.rejects(getUpdate(requested, request), { status: 409 })
    assert.equal(calls.length, 1)
  }
})

test('rejects unstable tags, malformed metadata, substituted files and oversized assets before downloading', async () => {
  const data = release()
  const file = data.assets[0]
  for (const change of [
    { tag_name: 'v2.0.0-beta' }, { tag_name: 'v1.02.3' }, { prerelease: true }, { draft: true },
    { assets: [] }, { assets: [file, file] }, { assets: [{ ...file, state: 'open' }] },
    { assets: [{ ...file, browser_download_url: base + '9.9.9/Kickerboard.zip' }] },
    { assets: [{ ...file, digest: 'sha256:abc' }] }, { assets: [{ ...file, digest: null }] },
    { assets: [{ ...file, size: 64 * 1024 * 1024 + 1 }] },
  ]) {
    const { request, calls } = mock(Response.json({ ...data, ...change }))
    await assert.rejects(getUpdate(undefined, request), { status: 502 })
    assert.equal(calls.length, 1)
  }
})

test('checks the GitHub digest or exact sha256sum sidecar and rejects tampering before delivery', async () => {
  const metadata = release()
  const file = metadata.assets[0]
  const sidecar = (line: string) => Response.json({
    ...metadata, assets: [{ ...file, digest: null }, {
      name: file.name + '.sha256', state: 'uploaded', size: line.length,
      browser_download_url: file.browser_download_url + '.sha256',
    }],
  })
  const line = hash + '  Kickerboard.zip\n'
  const fallback = mock(sidecar(line), new Response(line), new Response(zip))
  assert.deepEqual(await getUpdate(latest, fallback.request), zip)
  assert.equal(fallback.calls[1].url, file.browser_download_url + '.sha256')
  const wrong = hash + '  Other.zip'
  await assert.rejects(getUpdate(latest, mock(sidecar(wrong), new Response(wrong)).request), /Prüfsumme/)
  const tampered = Buffer.from(zip)
  tampered[5]++
  await assert.rejects(getUpdate(latest, mock(Response.json(metadata), new Response(tampered)).request), /Prüfsumme/)
  await assert.rejects(getUpdate(latest, mock(Response.json(metadata), new Response('short')).request), /Dateigröße/)
  await assert.rejects(getUpdate(latest, mock(Response.json(metadata), new Response('x'.repeat(zip.length + 1))).request), /zu groß/)
})

test('redirects must stay on GitHub HTTPS release storage and cannot loop', async () => {
  for (const url of ['http://release-assets.githubusercontent.com/path', 'https://release-assets.githubusercontent.com.invalid/file',
    'https://name@objects.githubusercontent.com/file', 'https://objects.githubusercontent.com:8443/file']) {
    const { calls, request } = mock(Response.json(release()), Response.redirect(url))
    await assert.rejects(getUpdate(latest, request), { status: 502 })
    assert.equal(calls.length, 2)
  }
  const redirects = mock(Response.json(release()), ...Array.from({ length: 5 }, () => Response.redirect(storage)))
  await assert.rejects(getUpdate(latest, redirects.request), { status: 502 })
  assert.equal(redirects.calls.length, 5)
  const moved = mock(Response.redirect(storage))
  await assert.rejects(getUpdate(undefined, moved.request), { status: 502 })
  assert.equal(moved.calls.length, 1)
})

test('timeouts, GitHub limits and bad responses return safe errors', async () => {
  for (const status of [403, 429]) {
    await assert.rejects(getUpdate(undefined, mock(new Response('private', { status })).request), { status: 429 })
  }
  const timeout = async () => { throw new DOMException('private', 'TimeoutError') }
  await assert.rejects(getUpdate(undefined, timeout), { status: 504, message: /nicht rechtzeitig/ })
  await assert.rejects(getUpdate(undefined, mock(new Response('private')).request), /ungültige Versionsdaten/)
  const oversized = new Response('', { headers: { 'Content-Length': '5000000' } })
  await assert.rejects(getUpdate(undefined, mock(oversized).request), /zu groß/)
})
