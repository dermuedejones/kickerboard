import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'

const linux = { skip: process.platform !== 'linux' || process.getuid?.() === 0 }
const scripts = join(import.meta.dirname, '..', 'scripts')

function setup(t: TestContext) {
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'init-kb-'))
  const home = join(tmp, 'User home')
  const app = join(tmp, "Alex's Kickerboard")
  const init = join(app, 'scripts/init-kb.sh')
  const kb = join(home, '.local/bin/kb')
  mkdirSync(home)
  mkdirSync(dirname(init), { recursive: true })
  copyFileSync(join(scripts, 'init-kb.sh'), init)
  copyFileSync(join(scripts, 'kickerboard.mjs'), join(app, 'scripts/kickerboard.mjs'))
  writeFileSync(join(app, 'server.ts'), 'throw Error("Server must not start")')
  writeFileSync(join(app, 'package.json'), '{"name":"kickerboard","version":"1.9.7","type":"module"}')
  writeFileSync(join(home, '.bashrc'), '# existing shell settings\n')
  writeFileSync(join(tmp, 'sudo'), '#!/bin/sh\ntouch "$HOME/sudo-called"\nexit 1\n', { mode: 0o755 })
  t.after(() => {
    try {
      assert.deepEqual(readdirSync(home).filter(name => name !== '.local'), ['.bashrc'])
      assert.equal(readFileSync(join(home, '.bashrc'), 'utf8'), '# existing shell settings\n')
    } finally { rmSync(tmp, { recursive: true, force: true }) }
  })

  function run(command: string, args: string[], cwd = tmp) {
    const result = spawnSync(command, args, {
      cwd, encoding: 'utf8', timeout: 10_000,
      env: { HOME: home, PATH: [tmp, dirname(process.execPath), '/usr/bin', '/bin'].join(':') },
    })
    assert.ifError(result.error)
    return result
  }
  function ok(command: string, args: string[], cwd?: string) {
    const result = run(command, args, cwd)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }
  return { tmp, home, app, init, kb, run, ok }
}

test('kb installs per user, works immediately when sourced and uninstalls cleanly', linux, t => {
  const { home, app, init, kb, ok } = setup(t)
  ok('bash', [init, '--dry-run'])
  assert.equal(existsSync(join(home, '.local')), false)
  const sourced = ok('bash', ['-c', 'source scripts/init-kb.sh --install && cd "$HOME" && kb --help'], app)
  const installed = readFileSync(kb, 'utf8')
  ok('bash', [init])
  assert.equal(readFileSync(kb, 'utf8'), installed)
  const help = ok(kb, ['--help'])
  assert.match(help, /admin-url/)
  assert.ok(sourced.endsWith(help))
  ok('bash', [init, '--uninstall'])
  assert.equal(existsSync(kb), false)
})

test('kb resolves fnm once and follows active releases and rollback from any working directory', linux, t => {
  const { tmp, home, app, kb, run, ok } = setup(t)
  const node = join(tmp, 'fnm temporary node')
  symlinkSync(process.execPath, node)
  const state = join(app, '.kickerboard/state.json')
  function release() {
    const id = crypto.randomUUID()
    const dir = join(app, '.kickerboard/versions', id)
    mkdirSync(join(dir, 'scripts'), { recursive: true })
    for (const file of ['server.ts', 'package.json', 'scripts/init-kb.sh'])
      copyFileSync(join(app, file), join(dir, file))
    const cli = join(dir, 'scripts/kickerboard.mjs')
    writeFileSync(cli, 'console.log(JSON.stringify({cli:import.meta.filename,args:process.argv.slice(2)}))')
    return { id, dir, cli }
  }
  const first = release(), next = release()
  const activate = (active?: string, phase = 'updated') => writeFileSync(state, JSON.stringify({ active, phase }))
  activate(first.id)
  ok('bash', [join(first.dir, 'scripts/init-kb.sh'), '--dir', first.dir, '--node', node])
  unlinkSync(node)
  writeFileSync(join(tmp, 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const args = ['health', '--json', '--port', '8080']
  function check(expected: string) {
    const { cli, args: received } = JSON.parse(ok(kb, args, home))
    assert.equal(cli, expected)
    assert.deepEqual(received, ['--dir', app, ...args])
  }
  check(first.cli)
  activate(next.id)
  check(next.cli)
  activate(first.id, 'rollback')
  check(first.cli)
  activate(undefined, 'rollback')
  assert.match(ok(kb, ['--help'], home), /admin-url/)
  activate('../..')
  const invalid = run(kb, ['--help'])
  assert.notEqual(invalid.status, 0)
  assert.doesNotMatch(invalid.stdout, /admin-url/)
})

test('neither install nor uninstall overwrites an unrelated kb command', linux, t => {
  const { init, kb, run } = setup(t)
  mkdirSync(dirname(kb), { recursive: true })
  const original = '#!/bin/sh\necho other-command\n'
  writeFileSync(kb, original, { mode: 0o755 })
  for (const action of ['--install', '--uninstall']) {
    assert.notEqual(run('bash', [init, action]).status, 0)
    assert.equal(readFileSync(kb, 'utf8'), original)
  }
})
