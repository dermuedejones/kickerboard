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
    + 'HTTPS=1\nPORT=3210\nIGNORE=$(touch "$HOME/env-sourced")\n' + config
  writeFileSync(join(app, '.env'), dotenv)

  // Even a broken dry run must not contact systemd or request sudo in CI.
  for (const command of ['sudo', 'systemctl']) {
    writeFileSync(join(tmp, command), '#!/bin/sh\ntouch "$HOME/unexpected-call"\nexit 1\n', { mode: 0o755 })
  }
  function run(action: '--dry-run' | '--admin-url', node = process.execPath, dir = app, ...args: string[]) {
    const files = () => readdirSync(tmp, { recursive: true }).sort()
    const before = files()
    const result = spawnSync('bash', [installer, action, '--dir', dir, '--node', node, ...args], {
      cwd: tmp, encoding: 'utf8', timeout: 10_000,
      env: { HOME: tmp, PATH: tmp + ':' + process.env.PATH, USER: userInfo().username },
    })
    assert.ifError(result.error)
    assert.deepEqual(files(), before)
    assert.equal(readFileSync(join(app, '.env'), 'utf8'), dotenv)
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-(telegram|openai)-secret/)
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
})

test('systemd keeps the original installation and resolves temporary fnm symlinks', unprivilegedLinux, t => {
  const { app, tmp, run } = setup(t)
  const version = join(app, '.kickerboard/versions/new-release')
  mkdirSync(version, { recursive: true })
  const link = join(tmp, 'temporary node')
  symlinkSync(process.execPath, link)
  const preview = run('--dry-run', link, version)
  assert.equal(preview.status, 0, preview.stderr)
  assert.equal(preview.stdout, run('--dry-run').stdout)
})

test('only --admin-url prints the private link and reads .env without running it', unprivilegedLinux, t => {
  const { app, run } = setup(t, 'HTTPS_HOST=kickertisch\n')
  const key = 'fixture-admin-secret'.repeat(2)
  mkdirSync(join(app, 'data'))
  writeFileSync(join(app, 'data/admin.key'), key)
  const unit = run('--dry-run')
  assert.equal(unit.status, 0, unit.stderr)
  assert.ok(!(unit.stdout + unit.stderr).includes(key))
  const url = run('--admin-url')
  assert.equal(url.status, 0, url.stderr)
  assert.equal(url.stdout.trim(), 'https://localhost:3210/#admin/' + key)
})

test('admin URL uses the external certificate hostname and rejects malformed hosts', unprivilegedLinux, t => {
  const key = 'fixture-admin-secret'.repeat(2)
  for (const host of ['kicker.example.org', 'bad.example/@other.example']) {
    const { app, run } = setup(t, 'HTTPS_CERT=chain.pem\nHTTPS_KEY=key.pem\nHTTPS_HOST=' + host + '\n')
    mkdirSync(join(app, 'data'))
    writeFileSync(join(app, 'data/admin.key'), key)
    const url = run('--admin-url')
    if (host === 'kicker.example.org') {
      assert.equal(url.status, 0, url.stderr)
      assert.equal(url.stdout.trim(), 'https://kicker.example.org:3210/#admin/' + key)
    } else {
      assert.notEqual(url.status, 0)
      assert.ok(!(url.stdout + url.stderr).includes(key))
    }
  }
})

test('systemd dry run rejects root, outdated Node and unbuilt apps', unprivilegedLinux, t => {
  const { app, tmp, run } = setup(t)
  const root = run('--dry-run', process.execPath, app, '--user', 'root')
  assert.notEqual(root.status, 0)
  assert.equal(root.stdout, '')
  assert.match(root.stderr, /root/)
  const oldNode = join(tmp, 'node')
  writeFileSync(oldNode, '#!/bin/sh\necho v22.12.0\n', { mode: 0o755 })
  const outdated = run('--dry-run', oldNode)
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
  const { status, stdout, stderr } = run('--dry-run')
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
