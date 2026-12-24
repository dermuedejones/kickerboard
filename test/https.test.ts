import assert from 'node:assert/strict'
import { createPrivateKey, X509Certificate } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createSecureContext } from 'node:tls'
import { localHttps } from '../src/localHttps.ts'

const day = 86_400_000
function setup(t: TestContext) {
  mkdirSync('scratch', { recursive: true })
  const tmp = mkdtempSync(join('scratch', 'https-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const dir = join(tmp, 'https')
  const start = (args: string[] = [], env: Record<string, string> = {}, addresses: string[] = []) =>
    localHttps({ args, env, dir, addresses })
  return { dir, start }
}

test('HTTP is the default and invalid HTTPS options fail without generating files', t => {
  const { dir, start } = setup(t)
  assert.equal(start(), undefined)
  assert.equal(start([], { HTTPS: '0' }), undefined)
  for (const host of ['', 'https://pc', 'pc:1234', '../../x', '*.lan', '999.999.999.999']) {
    assert.throws(() => start(['--https=' + host]), /HTTPS_HOST/)
  }
  assert.throws(() => start([], { HTTPS: 'yes' }), /HTTPS=1/)
  assert.throws(() => start([], { HTTPS_CERT: 'missing' }), /HTTPS_KEY/)
  assert.throws(() => start([], { HTTPS_KEY: 'missing' }), /HTTPS_CERT/)
  const paths = { HTTPS_CERT: join(dir, 'absent.crt'), HTTPS_KEY: join(dir, 'absent.key') }
  assert.throws(() => start([], paths), /HTTPS_HOST/)
  assert.throws(() => start(['--https=pc.lan'], paths), /PEM/)
  assert.equal(existsSync(dir), false)
})

test('generated CA signs a restricted server certificate and survives restarts, LAN changes and renewal', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { dir, start } = setup(t)
  const addresses = ['192.168.10.17', '172.16.0.2', '10.0.0.3', '203.0.113.1', '172.32.0.1']
  const first = start(['--https'], {}, addresses)!
  assert.equal(first.host, addresses[0])
  assert.deepEqual(first.lanHosts, addresses.slice(0, 3))
  assert.equal(first.rootPath, join(dir, 'Kickerboard-CA.crt'))
  const root = new X509Certificate(readFileSync(first.rootPath!))
  assert.ok(root.ca && root.verify(root.publicKey))
  assert.equal(first.fingerprint, root.fingerprint256)
  if (process.platform !== 'win32') {
    for (const file of ['Kickerboard-CA.key', 'Kickerboard.key']) {
      assert.equal(statSync(join(dir, file)).mode & 0o077, 0)
    }
  }
  const leaf = new X509Certificate(first.cert)
  assert.ok(!leaf.ca && leaf.checkIssued(root) && leaf.verify(root.publicKey))
  assert.ok(leaf.checkPrivateKey(createPrivateKey(first.key)))
  assert.ok(leaf.validToDate.getTime() - leaf.validFromDate.getTime() <= 365 * day)
  assert.ok(leaf.keyUsage?.includes('1.3.6.1.5.5.7.3.1'))
  assert.equal(leaf.checkIP(first.host), first.host)
  assert.doesNotMatch(leaf.subjectAltName!, /fritz\.box/)
  assert.equal(leaf.checkHost('localhost'), 'localhost')
  for (const ip of ['127.0.0.1', ...addresses.slice(0, 3)]) assert.equal(leaf.checkIP(ip), ip)
  for (const ip of addresses.slice(3)) assert.equal(leaf.checkIP(ip), undefined)
  createSecureContext(first)

  const restart = start([], { HTTPS: '1' }, addresses.toReversed())!
  assert.ok(first.cert.equals(restart.cert) && first.key.equals(restart.key))
  assert.equal(restart.host, '10.0.0.3')
  const pinned = start(['--https=192.168.10.17'], { HTTPS_HOST:'old.fritz.box' }, addresses)!
  assert.equal(pinned.host, addresses[0])
  assert.equal(pinned.lanHosts, undefined)
  assert.equal(new X509Certificate(pinned.cert).checkIP(pinned.host), pinned.host)
  const changed = start(['--https=spiel.lan'], { HTTPS_HOST: 'unused.lan' }, addresses)!
  assert.equal(changed.host, 'spiel.lan')
  assert.ok(!changed.cert.equals(first.cert))
  assert.equal(new X509Certificate(changed.cert).checkHost('spiel.lan'), 'spiel.lan')
  const moved = start([], { HTTPS_HOST: 'spiel.lan' }, ['10.0.0.4'])!
  assert.equal(new X509Certificate(moved.cert).checkIP('192.168.10.17'), undefined)
  assert.equal(new X509Certificate(moved.cert).checkIP('10.0.0.4'), '10.0.0.4')
  const ip = start([], { HTTPS_HOST: '10.0.0.5' })!
  assert.equal(new X509Certificate(ip.cert).checkIP(ip.host), ip.host)
  t.mock.timers.tick(366 * day)
  const renewed = start(['--https=10.0.0.5'])!
  assert.ok(!ip.cert.equals(renewed.cert))
  assert.equal(renewed.fingerprint, first.fingerprint)
  const fresh = new X509Certificate(renewed.cert)
  assert.ok(fresh.verify(root.publicKey) && fresh.validToDate.getTime() > Date.now())
  t.mock.timers.tick(3651 * day)
  assert.throws(() => start(['--https']), /CA abgelaufen/)
})

test('automatic HTTPS preserves trust after a move and only advertises available private IPv4 addresses', t => {
  const { start } = setup(t)
  const legacy = hostname().split('.')[0].toLowerCase() + '.fritz.box'
  const original = start(['--https=' + legacy], {}, ['192.168.2.4'])!
  const upgraded = start(['--https'], {}, ['192.168.2.4', '192.168.2.4'])!
  assert.deepEqual(upgraded.lanHosts, ['192.168.2.4'])
  assert.ok(original.cert.equals(upgraded.cert))
  const moved = start([], { HTTPS:'1' }, ['10.0.0.9'])!
  const cert = new X509Certificate(moved.cert)
  assert.equal(moved.host, '10.0.0.9')
  assert.equal(cert.checkHost(legacy), legacy)
  assert.equal(cert.checkIP('10.0.0.9'), '10.0.0.9')
  assert.equal(cert.checkIP('192.168.2.4'), undefined)
  assert.equal(moved.fingerprint, original.fingerprint)
  const offline = start(['--https'], {}, ['::1', '127.0.0.1', '169.254.1.1', '198.51.100.22'])!
  assert.deepEqual(offline.lanHosts, [])
  assert.equal(offline.host, 'localhost')
  assert.equal(new X509Certificate(offline.cert).checkHost('localhost'), 'localhost')
})

test('provided PEM files must match each other and the host, without creating a local CA', t => {
  const { dir, start } = setup(t)
  const first = start(['--https=test.lan'])!
  const externalDir = join(dir, 'unused')
  const env = {
    HTTPS_HOST: first.host,
    HTTPS_CERT: join(dir, 'Kickerboard.crt'),
    HTTPS_KEY: join(dir, 'Kickerboard.key'),
  }
  const provided = (overrides = {}) => localHttps({ args: [], env: { ...env, ...overrides }, dir: externalDir })
  const config = provided()!
  assert.ok(config.cert.equals(first.cert) && config.key.equals(first.key))
  assert.equal(config.rootPath, undefined)
  assert.equal(config.fingerprint, undefined)
  assert.throws(() => provided({ HTTPS_HOST: 'other.lan' }), /HTTPS_HOST/)
  assert.throws(() => provided({ HTTPS_KEY: join(dir, 'Kickerboard-CA.key') }), /PEM/)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 366 * day })
  assert.throws(() => provided(), /abgelaufen/)
  assert.equal(existsSync(externalDir), false)
})

test('missing, corrupt or unrelated files never cause a silent CA or private key replacement', t => {
  const { dir, start } = setup(t)
  const launch = () => start(['--https=pc.lan'])
  const first = launch()!
  const rootPath = first.rootPath!
  const root = readFileSync(rootPath)
  const caKey = join(dir, 'Kickerboard-CA.key')
  const serverKey = join(dir, 'Kickerboard.key')
  const original = readFileSync(caKey)
  writeFileSync(serverKey, original)
  assert.throws(() => start(['--https=changed.lan']), /Serverzertifikat/)
  assert.ok(readFileSync(serverKey).equals(original))
  writeFileSync(serverKey, first.key)
  writeFileSync(rootPath, 'invalid')
  assert.throws(launch, /CA/)
  assert.equal(readFileSync(rootPath, 'utf8'), 'invalid')
  writeFileSync(rootPath, Buffer.concat([root, Buffer.from('\n-----BEGIN PRIVATE KEY-----\n')]))
  assert.throws(launch, /CA/)
  writeFileSync(rootPath, root)
  writeFileSync(caKey, first.key)
  assert.throws(launch, /CA/)
  assert.ok(readFileSync(caKey).equals(first.key))
  unlinkSync(caKey)
  assert.throws(launch, /unvollständig/)
  assert.equal(existsSync(caKey), false)
  unlinkSync(rootPath)
  assert.throws(launch, /unvollständig/)
  assert.equal(existsSync(rootPath), false)
})
