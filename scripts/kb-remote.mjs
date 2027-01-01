#!/usr/bin/env node
// Standalone client. Authentication and host key verification belong to OpenSSH.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'

const config = join(homedir(), '.config', 'kickerboard', 'remote.json')
const commands = [
  ['status', 'Server, database and services'],
  ['health', 'Health check'],
  ['urls', 'Public addresses'],
  ['admin-url', 'Show private admin link for the network'],
  ['logs', 'Last 80 service log lines'],
  ['follow', 'Live logs (Ctrl+C to end)'],
  ['init', 'Install or refresh kb on the Pi'],
  ['start', 'Start kickerboard.service'],
  ['restart', 'Restart kickerboard.service'],
  ['stop', 'Stop kickerboard.service'],
]
const usage = `node kb-remote.mjs setup USER@kickerboard.local [--dir /absolute/path]
node kb-remote.mjs [command] [--target USER@HOST] [--dir /absolute/path]
  No command opens a menu in a terminal. The default folder is ~/Kickerboard.
  Host aliases from your SSH config also work. Setup saves only target and folder.
` + commands.map(([key, description])=>'  '+key.padEnd(12)+description).join('\n') + `
  health --json         Machine-readable health check
  admin-url --local     Private recovery link for use on the Pi, even offline
  admin-url --network [shared|https|lan|vpn|ip]
                        Use shared HTTP or HTTPS, LAN, VPN DNS or VPN IP
  --port N              Override the application port for status, health or links
  --help                Show this help`

// The remote login may be non-interactive, with no fnm setup and no kb on PATH.
// Prefer the managed service's exact Node binary, even if the service is stopped.
const remote = `set -euo pipefail
fail() { echo "Kickerboard: $*" >&2; exit 1; }
dir=$1
action=$2
shift 2
if [[ -z $dir ]]; then dir="$HOME/Kickerboard"; fi
cd -P -- "$dir" || fail 'Check the remote folder with --dir.'
[[ -f server.ts && -f package.json ]] || fail 'Expected the original Kickerboard folder.'

case $action in
  logs|follow)
    opts=()
    if [[ $action == follow ]]; then opts=(-f); fi
    journalctl -u kickerboard.service -n 80 --no-pager "\${opts[@]}" |
      sed -u -E 's|#admin(qr)?/[^[:space:]]+|#admin/[private]|g'
    exit ;;
  start|restart|stop)
    path=$(systemctl show --property=WorkingDirectory --value kickerboard.service)
    [[ -n $path && $path -ef . ]] || fail 'Service and app folder do not match.'
    sudo systemctl "$action" kickerboard.service
    echo "kickerboard.service: $action OK"
    exit ;;
esac

unit=/etc/systemd/system/kickerboard.service
service_node=''
if [[ -r $unit ]] && grep -Fxq '# Managed by Kickerboard install-systemd.sh' "$unit"; then
  service_node=$(sed -n 's/^ExecStart="\\(.*\\)" server\\.ts$/\\1/p' "$unit" | sed 's/%%/%/g')
fi
node=''
for candidate in "$service_node" "$(type -P node || true)" \\
  "$HOME/.local/share/fnm/aliases/default/bin/node" "$HOME/.fnm/aliases/default/bin/node"; do
  if [[ -x $candidate && $("$candidate" --version) =~ ^v([0-9]+)\\. && \${BASH_REMATCH[1]} -ge 24 ]]; then
    node=$candidate
    break
  fi
done
[[ -n $node ]] || fail 'Node.js 24+ missing in SSH. Check the systemd installation or set fnm default 24.'

exec "$node" --input-type=module - "$action" "$@" <<'JS'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = process.cwd()
const [action,...args] = process.argv.slice(2)
try {
  function json(file) { return JSON.parse(readFileSync(file, 'utf8')) }
  if (json('package.json').name !== 'kickerboard') throw Error('Wrong app folder.')
  const state = '.kickerboard/state.json'
  const id = existsSync(state) ? json(state).active : undefined
  if (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))
    throw Error('Invalid active version.')
  const base = id === undefined ? root : join(root,'.kickerboard','versions',id)
  const file = join(base,'scripts',action === 'init' ? 'init-kb.sh' : 'kickerboard.mjs')
  if (!existsSync(file) || realpathSync(file) !== file)
    throw Error(action === 'init' ? 'Update the Pi to v1.9.7+ for init.' : 'CLI missing. Check folder and v1.9.5+.')
  if (action === 'init') {
    const child = spawnSync('bash',[file,'--install','--dir',root,'--node',process.execPath],{stdio:'inherit'})
    if (child.error) throw child.error
    process.exitCode = child.status ?? 1
  } else {
    process.argv = [process.execPath,file,action,'--dir',root,...args]
    await import(pathToFileURL(file).href)
  }
} catch (e) {
  console.error('Kickerboard:',e instanceof SyntaxError ? 'Check package.json and state.json.' : e.message)
  process.exitCode = 1
}
JS
`

// OpenSSH passes the command to the login shell as one string. Quote each
// argument independently, including paths containing spaces or apostrophes.
function quote(text) {
  return "'" + text.replaceAll("'", "'\\''") + "'"
}

async function menu(target) {
  console.log('Kickerboard · '+target)
  commands.forEach(([key,description],i)=>console.log('  '+(i+1)+') '+description+' ('+key+')'))
  const rl = createInterface({input:process.stdin,output:process.stdout})
  try {
    const choice = (await rl.question('Action (Enter to exit): ')).trim()
    if (!choice) return
    const action = commands[Number(choice)-1]?.[0]
    if (!action) throw Error('Unknown menu item.')
    if (['start','stop','restart','init'].includes(action) &&
        !/^y(es)?$/i.test((await rl.question(action+' on '+target+'? [y/N] ')).trim())) return
    return action
  } finally { rl.close() }
}

async function main() {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    target:{type:'string'},dir:{type:'string'},port:{type:'string'},
    json:{type:'boolean'},local:{type:'boolean'},network:{type:'boolean'},help:{type:'boolean',short:'h'},
  }})
  if (values.help || positionals[0]==='help') return console.log(usage)
  let [action] = positionals
  const setup = action === 'setup'
  if (positionals.length > (setup || values.network ? 2 : 1) || (setup && values.target) ||
      (values.network && (action !== 'admin-url' || values.local ||
        !['auto','shared','https','lan','vpn','ip'].includes(positionals[1] ?? 'auto')))) throw Error(usage)
  const saved = !setup && !values.target && existsSync(config) ? JSON.parse(readFileSync(config,'utf8')) : {}
  const target = setup ? positionals[1] : values.target ?? saved.target
  const dir = values.dir ?? saved.dir ?? ''
  if (typeof target !== 'string' || !/^(?:[a-zA-Z0-9_][\w.-]*@)?[a-zA-Z0-9][\w.-]*$/.test(target))
    throw Error('Specify an SSH alias or run: node kb-remote.mjs setup USER@kickerboard.local')
  if (typeof dir !== 'string' || (dir && !dir.startsWith('/')) || /[\x00-\x1f\x7f]/.test(dir))
    throw Error('Use an absolute Pi folder, e.g. /home/user/Kickerboard.')
  if (values.port !== undefined && (!/^[1-9]\d{0,4}$/.test(values.port) || Number(values.port)>65535))
    throw Error('Invalid application port.')
  if (!action) action = process.stdin.isTTY ? await menu(target) : 'status'
  if (!action) return
  if ((values.json && action !== 'health') || (values.local && action !== 'admin-url') ||
      (values.port && !['status','health','urls','admin-url'].includes(action))) throw Error(usage)
  if (setup) {
    mkdirSync(dirname(config),{recursive:true,mode:0o700})
    writeFileSync(config,JSON.stringify({target,dir})+'\n',{mode:0o600})
    console.log('Saved '+target+' · '+(dir || '~/Kickerboard')+' in '+config+'\nTry: node kb-remote.mjs status')
    return
  }
  if (!commands.some(([key])=>action===key)) throw Error(usage)
  const args = [dir,action]
  if (values.json) args.push('--json')
  if (values.port) args.push('--port',values.port)
  if (action === 'admin-url') {
    console.error('Private admin link. Keep this terminal private.')
    if (!values.local) args.push('--network')
    if (values.network && positionals[1]) args.push(positionals[1])
  }
  const tty = process.stdin.isTTY && ['start','stop','restart','follow'].includes(action)
  const command = 'bash -c '+[remote,'kb-remote',...args].map(quote).join(' ')
  const child = spawnSync('ssh',[tty ? '-t' : '-T','-o','ConnectTimeout=10','--',target,command],{stdio:'inherit'})
  if (child.error?.code==='ENOENT') throw Error('Install the OpenSSH client on this computer.')
  if (child.error) throw child.error
  if (child.status === 255) console.error('Check SSH access with: ssh '+target)
  process.exitCode = child.status ?? 1
}
main().catch(e=>{console.error('Kickerboard:',e.message);process.exitCode=1})
