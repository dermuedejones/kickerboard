import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'

const unprivilegedLinux = { skip: process.platform !== 'linux' || process.getuid?.() === 0 }
const installer = join(import.meta.dirname, '..', 'scripts', 'setup-avahi.sh')

function setup(t: TestContext) {
  const tmp = mkdtempSync(join(tmpdir(), 'kickerboard-avahi-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const env = { HOME: tmp, PATH: tmp + ':' + process.env.PATH }
  const config = 'HTTPS_HOST=old.local\nBOT_KEY=fixture-private-key\nIGNORE=$(touch "$HOME/env-sourced")\n'
  writeFileSync(join(tmp, '.env'), config)
  writeFileSync(join(tmp, 'hostname'), '#!/bin/sh\necho my-pi\n', { mode: 0o755 })
  // Both adapters are active. A query without a device filter sees Ethernet first.
  writeFileSync(join(tmp, 'ip'), `#!/bin/sh
eth="2: eth0    inet 192.168.10.88/24 brd 192.168.10.255 scope global dynamic eth0"
wifi="3: wlan0    inet 192.168.10.77/24 brd 192.168.10.255 scope global dynamic wlan0"
case " $* " in
  *" dev wlan0 "*) echo "$wifi" ;;
  *" dev eth0 "*) echo "$eth" ;;
  *" dev wlan1 "*) exit 0 ;;
  *" dev "*) touch "$HOME/unvalidated-device"; exit 1 ;;
  *) echo "$eth"; echo "$wifi" ;;
esac
`, { mode: 0o755 })
  for (const command of ['sudo', 'systemctl', 'apt-get', 'avahi-publish', 'avahi-resolve']) {
    writeFileSync(join(tmp, command), '#!/bin/sh\ntouch "$HOME/unexpected-call"\nexit 1\n', { mode: 0o755 })
  }
  const files = readdirSync(tmp).sort()
  function run(mode: '--help' | '--dry-run', ...args: string[]) {
    const result = spawnSync('bash', [installer, mode, ...args], {
      cwd: tmp, encoding: 'utf8', timeout: 10_000, env,
    })
    assert.ifError(result.error)
    assert.deepEqual(readdirSync(tmp).sort(), files)
    assert.equal(readFileSync(join(tmp, '.env'), 'utf8'), config)
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-private-key/)
    return result
  }
  return { tmp, env, run }
}

test('Avahi help lists setup options without contacting system services', unprivilegedLinux, t => {
  const { status, stdout, stderr } = setup(t).run('--help')
  assert.equal(status, 0, stderr)
  for (const option of ['--name', '--interface', '--service-user', '--dry-run', '--check', '--status', '--uninstall']) {
    assert.ok(stdout.includes(option))
  }
})

test('Avahi preview selects WLAN and renders an unprivileged boot service', unprivilegedLinux, t => {
  const { status, stdout, stderr } = setup(t).run('--dry-run')
  assert.equal(status, 0, stderr)
  assert.match(stdout, /\bkickerboard\.local\b/)
  assert.match(stdout, /\bwlan0\b/)
  assert.match(stdout, /192\.168\.10\.77\b/)
  assert.doesNotMatch(stdout, /192\.168\.10\.88\b/)
  assert.match(stdout, /^\[Service\]$/m)
  assert.match(stdout, /^DynamicUser=yes$/m)
  assert.ok(stdout.includes("RuntimeDirectory=kickerboard-mdns"))
  assert.match(stdout, /^WantedBy=multi-user\.target$/m)
})

test('Avahi supports a fixed unprivileged account and refuses root', unprivilegedLinux, t => {
  const { run } = setup(t)
  const username = userInfo().username
  const preview = run('--dry-run', '--service-user', username)
  assert.equal(preview.status, 0, preview.stderr)
  assert.ok(preview.stdout.split('\n').includes('User=' + username))
  assert.doesNotMatch(preview.stdout, /DynamicUser=yes/)
  assert.notEqual(run('--dry-run', '--service-user', 'root').status, 0)
})

test('Avahi accepts a label or .local name and follows the selected adapter', unprivilegedLinux, t => {
  const { run } = setup(t)
  for (const name of ['table-2', 'Table-2.LOCAL']) {
    const { status, stdout, stderr } = run('--dry-run', '--interface', 'eth0', '--name', name)
    assert.equal(status, 0, stderr)
    assert.match(stdout, /\btable-2\.local\b/)
    assert.doesNotMatch(stdout, /\.local\.local|192\.168\.10\.77\b/)
    assert.match(stdout, /192\.168\.10\.88\b/)
  }
})

test('Avahi refuses an adapter without an IPv4 address instead of falling back to Ethernet', unprivilegedLinux, t => {
  const { status, stdout, stderr } = setup(t).run('--dry-run', '--interface', 'wlan1')
  assert.notEqual(status, 0)
  assert.match(stderr, /wlan1|IPv4/i)
  assert.doesNotMatch(stdout, /192\.168\.10\.88|\[Service\]/)
})

test('Avahi rejects malformed names and unsafe service arguments', unprivilegedLinux, t => {
  const { run } = setup(t)
  for (const name of ['my-pi.local', 'localhost', '-bad', 'bad-', 'nested.host.local', 'host.example.org',
    'a'.repeat(64), 'test\nUser=root', '$(touch injected)']) {
    const result = run('--dry-run', '--name', name)
    assert.notEqual(result.status, 0, name)
    assert.doesNotMatch(result.stdout, /\[Service\]/)
  }
  for (const device of ['lo', '../wlan0', 'wlan0\nUser=root', 'wlan0;touch injected', '--help']) {
    const result = run('--dry-run', '--interface', device)
    assert.notEqual(result.status, 0, device)
    assert.doesNotMatch(result.stdout, /\[Service\]/)
  }
})

function probeFixture(t: TestContext) {
  const { tmp, env } = setup(t)
  const script = join(tmp, 'setup-avahi.sh')
  const source = readFileSync(installer, 'utf8')
    .replaceAll('/run/systemd/system', tmp)
    .replaceAll('/etc/systemd/system', tmp)
    .replaceAll('/usr/local/libexec', tmp)
    .replaceAll('/etc/avahi/hosts', join(tmp, 'hosts'))
    .replaceAll('/usr/bin/avahi-resolve', join(tmp, 'avahi-resolve'))
  writeFileSync(script, source)
  // Only a status read and a simulated transient resolver are allowed here.
  const stub = (cmd: string, body: string) => writeFileSync(join(tmp, cmd),
    '#!/bin/sh\nset -eu\necho "' + cmd + ' $*" >> "$HOME/trace"\n' + body + '\ntouch "$HOME/unexpected-call"\nexit 1\n',
    { mode: 0o755 })
  stub('dpkg-query', 'echo installed; exit 0')
  stub('systemctl', 'if [ "$*" = "is-active --quiet avahi-daemon.service" ]; then exit "$DAEMON"; fi')
  stub('sudo', 'if [ "$1" = systemd-run ]; then shift; exec "$HOME/systemd-run" "$@"; fi')
  stub('systemd-run', `while [ "$#" -gt 4 ]; do shift; done
if [ "$1" = "$HOME/avahi-resolve" ]; then shift; RESULT="$SERVICE" exec "$HOME/avahi-resolve" "$@"; fi`)
  stub('avahi-resolve', `if [ "$*" = "-4 -n kickerboard.local" ]; then
  case "$RESULT" in
    same) printf '%s\\t192.168.10.77\\n' "$3"; exit 0 ;;
    conflict) printf '%s\\t192.168.10.88\\n' "$3"; exit 0 ;;
    timeout) echo "Failed to resolve host name '$3': Timeout reached" >&2; exit 0 ;;
    denied) echo 'Failed to create client object: An unexpected D-Bus error occurred' >&2; exit 1 ;;
  esac
fi`)
  const trace = join(tmp, 'trace')
  writeFileSync(trace, '')
  const files = readdirSync(tmp).sort()
  const config = readFileSync(join(tmp, '.env'), 'utf8')
  return (login: string, service: string, args: string[] = [], daemon = '0') => {
    writeFileSync(trace, '')
    const result = spawnSync('bash', [script, '--check', ...args], {
      cwd: tmp, encoding: 'utf8', timeout: 5000,
      env: { ...env, RESULT: login, SERVICE: service, DAEMON: daemon },
    })
    assert.ifError(result.error)
    assert.deepEqual(readdirSync(tmp).sort(), files)
    assert.equal(readFileSync(join(tmp, '.env'), 'utf8'), config)
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-private-key/)
    const calls = readFileSync(trace, 'utf8')
    assert.match(calls, /^systemctl is-active --quiet avahi-daemon\.service$/m)
    return { ...result, calls }
  }
}

test('Avahi check probes both user contexts without installing or starting services', unprivilegedLinux, t => {
  const check = probeFixture(t)
  const username = userInfo().username
  for (const response of ['timeout', 'same']) {
    const args = response === 'timeout' ? [] : ['--service-user', username]
    const { status, stderr, calls } = check(response, response, args)
    assert.equal(status, 0, stderr)
    assert.equal(calls.match(/^avahi-resolve -4 -n kickerboard\.local$/gm)?.length, 2)
    const probe = calls.split('\n').find(line => line.startsWith('sudo systemd-run '))
    assert.ok(probe)
    assert.ok(probe.includes(args.length ? '-p User=' + username : '-p DynamicUser=yes'))
    assert.match(probe, /--setenv=LC_ALL=C .*avahi-resolve -4 -n kickerboard\.local$/)
  }
})

test('Avahi check rejects a new conflicting IPv4 address between queries', unprivilegedLinux, t => {
  const check = probeFixture(t)
  const { status, calls, stderr } = check('timeout', 'conflict')
  assert.match(calls, /^sudo systemd-run /m)
  assert.notEqual(status, 0)
  assert.match(stderr, /different|duplicate|conflict/i)
})

test('Avahi check treats D-Bus errors and an inactive daemon as failures', unprivilegedLinux, t => {
  const check = probeFixture(t)
  for (const [login, service] of [['denied', 'timeout'], ['timeout', 'denied']]) {
    const { status, calls, stderr } = check(login, service)
    assert.notEqual(status, 0)
    assert.match(stderr, /An unexpected D-Bus error occurred/)
    if (service === 'denied') {
      assert.match(calls, /^sudo systemd-run /m)
      assert.match(stderr, /--service-user/)
    } else assert.doesNotMatch(calls, /^sudo /m)
  }
  const inactive = check('same', 'same', [], '3')
  assert.notEqual(inactive.status, 0)
  assert.doesNotMatch(inactive.calls, /^sudo /m)
})

test('Avahi worker withdraws the alias on a DHCP change and again on disconnect', unprivilegedLinux, t => {
  const { tmp, env } = setup(t)
  // Capture the exact worker generated by the installer, without entering install mode.
  const worker = spawnSync('bash', ['-c', 'trap "render_worker > worker.sh" EXIT; source "$1" --dry-run', 'fixture', installer], {
    cwd: tmp, encoding: 'utf8', timeout: 5000, env,
  })
  assert.ifError(worker.error)
  assert.equal(worker.status, 0, worker.stderr)
  assert.match(readFileSync(join(tmp, 'worker.sh'), 'utf8'), /^#!\/bin\/bash/)
  writeFileSync(join(tmp, 'ip'), `#!/bin/sh
read -r address < "$HOME/address"
if [ -n "$address" ]; then echo "3: wlan0 inet $address/24 scope global wlan0"; fi
`)
  // Advance the simulated adapter before acknowledging publication. A normal
  // worker checks the address immediately and sends TERM to the old publisher.
  writeFileSync(join(tmp, 'avahi-publish'), `#!/bin/sh
trap 'echo withdrawn >> "$HOME/trace"; exit 0' TERM
echo "$*" >> "$HOME/trace"
echo "$NEXT" > "$HOME/address"
echo "Established under name '$3'"
count=0
while [ "$count" -lt 25 ]; do sleep 0.1; count=$((count + 1)); done
exit 1
`)
  writeFileSync(join(tmp, 'address'), '192.168.10.77\n')
  for (const next of ['192.168.10.99', '']) {
    const result = spawnSync('bash', ['worker.sh', 'wlan0', 'table.local'], {
      cwd: tmp, encoding: 'utf8', timeout: 5000, env: { ...env, NEXT: next, RUNTIME_DIRECTORY: tmp },
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(readFileSync(join(tmp, "alias"), "utf8").trim(), "table.local")
  }
  assert.deepEqual(readFileSync(join(tmp, 'trace'), 'utf8').trim().split('\n'), [
    '-a -R table.local 192.168.10.77', 'withdrawn',
    '-a -R table.local 192.168.10.99', 'withdrawn',
  ])
})
