import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'

const unprivilegedLinux = { skip: process.platform !== 'linux' || process.getuid?.() === 0 }
const installer = join(import.meta.dirname, '..', 'scripts', 'install-systemd.sh')
const key = 'fixture-admin-secret'.repeat(2)

function setup(t: TestContext, config = '') {
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'kickerboard-unit-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const app = join(tmp, 'Kickerboard 100%')
  mkdirSync(join(app, 'dist'), { recursive: true })
  writeFileSync(join(app, 'dist/index.html'), '<html></html>')
  writeFileSync(join(app, 'package.json'), '{"name":"kickerboard","type":"module","version":"1.0.0"}')
  writeFileSync(join(app, 'server.ts'), 'throw Error("Server started in dry run")')
  for (const name of ['web-push', 'node-forge']) {
    const dir = join(app, 'node_modules', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name }))
  }
  const dotenv = 'BOT_KEY=fixture-telegram-secret\nOPENAI_API_KEY=fixture-openai-secret\n'
    + 'IGNORE=$(touch "$HOME/env-sourced")\n' + config
  writeFileSync(join(app, '.env'), dotenv)
  mkdirSync(join(app, 'data'))
  writeFileSync(join(app, 'data/admin.key'), key)

  // Even a broken dry run must not contact systemd or request sudo in CI.
  for (const command of ['sudo', 'systemctl']) {
    writeFileSync(join(tmp, command), '#!/bin/sh\ntouch "$HOME/unexpected-call"\nexit 1\n', { mode: 0o755 })
  }
  function run(action: '--dry-run' | '--admin-url', options: {
    node?: string, dir?: string, port?: string | number, user?: string, script?: string,
  } = {}) {
    const files = () => readdirSync(tmp, { recursive: true }).sort()
    const before = files()
    const args = [options.script ?? installer, action, '--dir', options.dir ?? app, '--node', options.node ?? process.execPath]
    if (options.port !== undefined) args.push('--port', String(options.port))
    if (options.user) args.push('--user', options.user)
    const result = spawnSync('bash', args, {
      cwd: tmp, encoding: 'utf8', timeout: 10_000,
      env: { HOME: tmp, PATH: tmp + ':' + process.env.PATH, USER: userInfo().username },
    })
    assert.ifError(result.error)
    assert.deepEqual(files(), before)
    assert.equal(readFileSync(join(app, '.env'), 'utf8'), dotenv)
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-(telegram|openai)-secret/)
    if (action !== '--admin-url' || result.status !== 0) assert.ok(!(result.stdout + result.stderr).includes(key))
    return result
  }
  return { tmp, app, run }
}

test('systemd dry run renders a boot service for the current user without changing files', unprivilegedLinux, t => {
  const { app, run } = setup(t)
  const { status, stdout, stderr } = run('--dry-run')
  assert.equal(status, 0, stderr)
  assert.match(stdout, /^(?:#.*\n)*\[Unit\]\n/)
  const lines = stdout.split('\n')
  assert.ok(lines.includes('User=' + userInfo().username))
  assert.ok(lines.includes('WorkingDirectory=' + app.replaceAll('%', '%%')))
  assert.ok(lines.includes('ExecStart="' + realpathSync(process.execPath).replaceAll('%', '%%') + '" server.ts'))
  assert.ok(lines.includes('StandardOutput=null'))
  assert.ok(lines.includes('Restart=on-failure'))
  assert.match(stdout, /^WantedBy=multi-user\.target$/m)
  assert.doesNotMatch(stdout, /^Environment=PORT=|CAP_NET_BIND_SERVICE/m)
  const url = run('--admin-url')
  assert.equal(url.status, 0, url.stderr)
  assert.equal(url.stdout.trim(), 'http://localhost:3000/#admin/' + key)
})

test('systemd overrides the HTTP port and grants only low ports the bind capability', unprivilegedLinux, t => {
  const { run } = setup(t, 'PORT=3210\n')
  for (const port of [1, 80, 1023, 1024, 65535]) {
    const unit = run('--dry-run', { port })
    assert.equal(unit.status, 0, unit.stderr)
    const lines = unit.stdout.split('\n')
    assert.ok(lines.includes('User=' + userInfo().username))
    assert.ok(lines.includes('NoNewPrivileges=yes'))
    assert.deepEqual(lines.filter(line => line.startsWith('Environment=PORT=')), ['Environment=PORT=' + port])
    assert.deepEqual(lines.filter(line => /^(AmbientCapabilities|CapabilityBoundingSet)=/.test(line)).sort(),
      port < 1024 ? ['AmbientCapabilities=CAP_NET_BIND_SERVICE', 'CapabilityBoundingSet=CAP_NET_BIND_SERVICE'] : [])
    if (port === 80 || port === 1024) {
      const url = run('--admin-url', { port })
      assert.equal(url.status, 0, url.stderr)
      assert.equal(url.stdout.trim(), 'http://localhost' + (port === 80 ? '' : ':1024') + '/#admin/' + key)
    }
  }
})

test('low .env ports get bind permission without overriding the configured port', unprivilegedLinux, t => {
  for (const [config, host] of [['PORT=80\n', 'http://localhost'], ['HTTPS=1\nPORT=443\n', 'https://localhost']]) {
    const { run } = setup(t, config)
    const unit = run('--dry-run')
    assert.equal(unit.status, 0, unit.stderr)
    assert.doesNotMatch(unit.stdout, /^Environment=PORT=/m)
    assert.match(unit.stdout, /^AmbientCapabilities=CAP_NET_BIND_SERVICE$/m)
    assert.match(unit.stdout, /^CapabilityBoundingSet=CAP_NET_BIND_SERVICE$/m)
    const url = run('--admin-url')
    assert.equal(url.status, 0, url.stderr)
    assert.equal(url.stdout.trim(), host + '/#admin/' + key)
  }
})

test('admin URL picks up a saved override only for its own installation', unprivilegedLinux, t => {
  const { tmp, run } = setup(t, 'PORT=3210\n')
  const preview = run('--dry-run', { port: 80 })
  assert.equal(preview.status, 0, preview.stderr)
  // Point the read-only lookup at a fixture instead of writing to /etc/systemd.
  const script = join(tmp, 'installer.sh')
  writeFileSync(script, readFileSync(installer, 'utf8').replace('unit=/etc/systemd/system/$service', 'unit=$HOME/$service'))
  const service = join(tmp, 'kickerboard.service')
  writeFileSync(service, preview.stdout)
  const installed = run('--admin-url', { script })
  assert.equal(installed.status, 0, installed.stderr)
  assert.equal(installed.stdout.trim(), 'http://localhost/#admin/' + key)
  writeFileSync(service, preview.stdout.replace(/^WorkingDirectory=.*$/m, 'WorkingDirectory=/other'))
  const unrelated = run('--admin-url', { script })
  assert.equal(unrelated.status, 0, unrelated.stderr)
  assert.equal(unrelated.stdout.trim(), 'http://localhost:3210/#admin/' + key)
})

test('systemd rejects non-decimal and out-of-range ports without producing a unit', unprivilegedLinux, t => {
  const { run } = setup(t)
  for (const port of ['0', '65536', '-1', '+80', '80.0', '8e1', '0x50', '80\nUser=root']) {
    const unit = run('--dry-run', { port })
    assert.notEqual(unit.status, 0, port)
    assert.equal(unit.stdout, '', port)
    assert.match(unit.stderr, /port/i)
  }
  const invalidConfig = setup(t, 'PORT=65536\n').run('--dry-run')
  assert.notEqual(invalidConfig.status, 0)
  assert.equal(invalidConfig.stdout, '')
})

test('systemd keeps the original installation and resolves temporary fnm symlinks', unprivilegedLinux, t => {
  const { app, tmp, run } = setup(t)
  const version = join(app, '.kickerboard/versions/new-release')
  mkdirSync(version, { recursive: true })
  const link = join(tmp, 'temporary node')
  symlinkSync(process.execPath, link)
  const preview = run('--dry-run', { node: link, dir: version })
  assert.equal(preview.status, 0, preview.stderr)
  assert.equal(preview.stdout, run('--dry-run').stdout)
})

test('only --admin-url prints the private link and reads .env without running it', unprivilegedLinux, t => {
  const { run } = setup(t, 'HTTPS_HOST=kickertisch\nPORT=3210\n')
  const unit = run('--dry-run')
  assert.equal(unit.status, 0, unit.stderr)
  assert.doesNotMatch(unit.stdout, /^Environment=PORT=|CAP_NET_BIND_SERVICE/m)
  const url = run('--admin-url')
  assert.equal(url.status, 0, url.stderr)
  assert.equal(url.stdout.trim(), 'https://localhost:3210/#admin/' + key)
})

test('admin URL uses the external certificate hostname and rejects malformed hosts', unprivilegedLinux, t => {
  for (const host of ['kicker.example.org', 'bad.example/@other.example']) {
    const { run } = setup(t, 'PORT=3210\nHTTPS_CERT=chain.pem\nHTTPS_KEY=key.pem\nHTTPS_HOST=' + host + '\n')
    const url = run('--admin-url')
    if (host === 'kicker.example.org') {
      assert.equal(url.status, 0, url.stderr)
      assert.equal(url.stdout.trim(), 'https://kicker.example.org:3210/#admin/' + key)
      const standard = run('--admin-url', { port: 443 })
      assert.equal(standard.status, 0, standard.stderr)
      assert.equal(standard.stdout.trim(), 'https://kicker.example.org/#admin/' + key)
    } else {
      assert.notEqual(url.status, 0)
    }
  }
})

test('systemd dry run rejects root, outdated Node and unbuilt apps', unprivilegedLinux, t => {
  const { app, tmp, run } = setup(t)
  const root = run('--dry-run', { user: 'root' })
  assert.notEqual(root.status, 0)
  assert.equal(root.stdout, '')
  assert.match(root.stderr, /root/)
  const oldNode = join(tmp, 'node')
  writeFileSync(oldNode, '#!/bin/sh\necho v22.12.0\n', { mode: 0o755 })
  const outdated = run('--dry-run', { node: oldNode })
  assert.notEqual(outdated.status, 0)
  assert.equal(outdated.stdout, '')
  assert.match(outdated.stderr, /Node.js 24/)
  unlinkSync(join(app, 'dist/index.html'))
  const unbuilt = run('--dry-run')
  assert.notEqual(unbuilt.status, 0)
  assert.equal(unbuilt.stdout, '')
  assert.match(unbuilt.stderr, /dist|build/i)
})

test('systemd accepts the generated unit offline', unprivilegedLinux, t => {
  const { tmp, run } = setup(t)
  const { status, stdout, stderr } = run('--dry-run', { port: 80 })
  assert.equal(status, 0, stderr)
  const unit = join(tmp, 'kickerboard.service')
  writeFileSync(unit, stdout)
  const check = spawnSync('systemd-analyze', [
    '--user', '--generators=no', '--recursive-errors=no', 'verify', unit,
  ], {
    encoding: 'utf8', timeout: 10_000,
    env: { PATH: process.env.PATH, XDG_RUNTIME_DIR: tmp, HOME: tmp, LC_ALL: 'C' },
  })
  if ((check.error as NodeJS.ErrnoException)?.code === 'ENOENT' || /unrecognized option|SO_PASSCRED failed/.test(check.stderr)) {
    return t.skip('Offline systemd verifier unavailable in this environment')
  }
  assert.ifError(check.error)
  assert.equal(check.status, 0, check.stderr)
})
