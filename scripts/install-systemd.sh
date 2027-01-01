#!/usr/bin/env bash
# Install an existing Kickerboard folder as a system service on Debian / Raspberry Pi OS.
set -euo pipefail

service=kickerboard.service
unit=/etc/systemd/system/$service
marker='# Managed by Kickerboard install-systemd.sh'
fail() { printf 'Kickerboard: %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
Run as the normal account that owns Kickerboard. Stop any manually started server first.
  bash install-systemd.sh [--dir PATH] [--node PATH] [--user NAME] [--port N] [--dry-run]
  bash install-systemd.sh --admin-url [--dir PATH] [--node PATH] [--user NAME] [--port N]
  bash install-systemd.sh --uninstall
  --dir PATH    Existing Kickerboard folder containing server.ts and dist
  --node PATH   Node.js 24+ executable (default: active node, including fnm)
  --user NAME   Non-root service account (default: caller or sudo user)
  --port N      Override PORT for this service (1-65535, default: .env or 3000)
  --dry-run     Print the unit without changing the system
  --admin-url   Show the private admin URL in this terminal
  --uninstall   Stop, disable and remove only the managed unit, keeping all data
HELP
}

mode=install
app=''
node=''
port=''
account=${SUDO_USER:-$(id -un)}
while (($#)); do
  case $1 in
    --dir|--node|--user|--port)
      [[ -n ${2:-} ]] || fail "Missing value for $1."
      case $1 in
        --dir) app=$2 ;;
        --node) node=$2 ;;
        --user) account=$2 ;;
        --port) port=$2 ;;
      esac
      shift 2 ;;
    --dry-run|--admin-url|--uninstall)
      [[ $mode == install ]] || fail 'Choose only one action.'
      mode=$1
      shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unknown option $1. See --help." ;;
  esac
done

# Only these commands require system privileges. Never run Node as root.
privileged=()
if (( EUID != 0 )); then privileged=(sudo); fi
as_service() {
  if (( EUID == 0 )); then runuser -u "$account" -- "$@"; else "$@"; fi
}
check_system() {
  [[ -d /run/systemd/system ]] && command -v systemctl >/dev/null || fail 'This machine must be running systemd. Use --dry-run to inspect the unit.'
  if (( EUID != 0 )); then
    command -v sudo >/dev/null || fail 'Install sudo or run as root with --user and --node.'
  fi
  [[ ! -L $unit ]] || fail "Refusing to modify a symlink at $unit."
  if [[ -e $unit ]]; then
    [[ -f $unit && $(head -n 1 "$unit") == "$marker" ]] || fail "There is already an unmanaged unit at $unit."
  else
    # A missing unit can return a non-zero status. Require an explicit
    # not-found state so a failed bus connection cannot hide another unit.
    local state
    state=$(systemctl show --property=LoadState --value "$service" || true)
    [[ -n $state ]] || fail "Could not check $service with systemd."
    [[ $state == not-found ]] || fail "Another unit exists for $service ($state)."
  fi
}

if [[ $mode == --uninstall ]]; then
  check_system
  [[ -e $unit ]] || { echo 'No managed Kickerboard service is installed.'; exit 0; }
  "${privileged[@]}" systemctl disable --now "$service"
  "${privileged[@]}" rm -- "$unit"
  "${privileged[@]}" systemctl daemon-reload
  echo 'Service removed. Kickerboard files and data are unchanged.'
  exit 0
fi

[[ $account =~ ^[a-zA-Z_][a-zA-Z0-9._-]*$ ]] && uid=$(id -u "$account" 2>/dev/null) || fail 'Specify an existing Linux account with --user.'
(( uid != 0 )) || fail 'Run as the Kickerboard owner or specify a non-root account with --user.'
(( EUID == 0 || EUID == uid )) || fail 'Run as the selected service account or use sudo with --user.'

if [[ -z $app ]]; then
  here=$(dirname -- "$(realpath -e -- "${BASH_SOURCE[0]}")")
  if [[ -f $here/server.ts ]]; then app=$here
  elif [[ ${here##*/} == scripts && -f $here/../server.ts ]]; then app=$here/..
  else app=$PWD
  fi
fi
app=$(realpath -e -- "$app") || fail 'Kickerboard folder not found. Use --dir.'
# An in-app update puts new scripts under .kickerboard/versions/<uuid>.
# Always launch the original supervisor with its original data directory.
if [[ $app =~ ^(.+)/\.kickerboard/versions/[^/]+$ ]]; then app=${BASH_REMATCH[1]}; fi
[[ -f $app/server.ts && -f $app/package.json ]] || fail 'Cannot find server.ts and package.json. Set --dir to the Kickerboard folder.'
[[ -f $app/dist/index.html ]] || fail 'Missing dist/index.html. Extract the complete release ZIP or run npm run build.'
for dependency in node-forge web-push; do
  [[ -f $app/node_modules/$dependency/package.json ]] || fail "Missing $dependency. Extract the complete ZIP or run npm ci in the source checkout."
done
as_service test -w "$app" && as_service test -x "$app" || fail "$account needs write and directory access to $app."
for path in server.ts package.json dist/index.html; do
  as_service test -r "$app/$path" || fail "$account cannot read $app/$path."
done
for path in data backups .kickerboard data/kicker.sqlite; do
  if [[ -e $app/$path ]]; then as_service test -w "$app/$path" || fail "$account cannot write $app/$path."; fi
done
if [[ -e $app/.env ]]; then as_service test -r "$app/.env" || fail "$account cannot read $app/.env."; fi

if [[ -z $node ]]; then node=$(type -P node || true); fi
[[ -n $node ]] || fail 'Node.js 24+ is required. Activate it with fnm or specify --node.'
node=$(realpath -e -- "$node") || fail 'Cannot resolve the Node.js executable.'
# Do not store a temporary fnm shell symlink or depend on a shell profile.
[[ -f $node && -x $node ]] || fail 'Invalid Node.js executable.'
version=$(as_service "$node" --version) || fail "$account could not run Node.js."
[[ $version =~ ^v([0-9]+)\. && ${BASH_REMATCH[1]} -ge 24 ]] || fail "Node.js 24+ required. Found $version. Activate Node 24 and run the installer again."

# Parse .env just like the server. Never load it as shell code or embed its
# other settings in the world-readable unit. A lookup uses the installed
# service's explicit port override only if it belongs to this installation.
config() {
  as_service "$node" --input-type=module - "$app" "$mode" "$port" "$unit" "$marker" <<'JS'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
const [app,mode,override,unit,marker] = process.argv.slice(2)
process.chdir(app)
const env = existsSync('.env') ? parseEnv(readFileSync('.env','utf8')) : {}
let installed
if (mode === '--admin-url' && !override && existsSync(unit)) {
  const lines = readFileSync(unit,'utf8').split('\n')
  if (lines[0] === marker && lines.includes('WorkingDirectory='+app.replaceAll('%','%%'))) {
    installed = lines.find(line=>line.startsWith('Environment=PORT='))?.slice('Environment=PORT='.length)
    const dropIn = unit+'.d/90-pi2help-port.conf'
    if (existsSync(dropIn) && readFileSync(dropIn,'utf8').trim() ===
        '# Managed by Pi2help move-kickerboard.sh\n[Service]\nEnvironment=PORT=3001') installed = '3001'
  }
}
const port = override || installed || env.PORT || '3000'
if (!/^[1-9]\d{0,4}$/.test(port) || Number(port)>65535) throw new Error('Port must be a decimal number from 1 to 65535.')
const scheme = env.HTTPS === '1' || env.HTTPS_HOST ? 'https' : 'http'
if (mode !== '--admin-url') {
  console.log(port,scheme)
  process.exit(0)
}
if (!existsSync('data/admin.key')) throw new Error('Start Kickerboard first.')
const key = readFileSync('data/admin.key','utf8').trim()
if (!/^[\w-]{32,100}$/.test(key)) throw new Error('Check data/admin.key.')
// A supplied certificate normally covers its DNS name only. The built-in
// certificate always covers localhost, including over an SSH tunnel.
let host = 'localhost'
if (env.HTTPS_CERT || env.HTTPS_KEY) {
  host = env.HTTPS_HOST?.trim().toLowerCase()
  if (!env.HTTPS_CERT || !env.HTTPS_KEY || !host || host.length > 253 ||
      !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
    throw new Error('Check HTTPS_HOST, HTTPS_CERT and HTTPS_KEY.')
}
console.log(new URL(scheme+'://'+host+':'+port).origin+'/#admin/'+key)
JS
}
if [[ $mode == --admin-url ]]; then config; exit 0; fi
settings=$(config)
read -r effective_port scheme <<< "$settings"
[[ $effective_port =~ ^[1-9][0-9]{0,4}$ && $effective_port -le 65535 ]] || fail 'Invalid port.'
if [[ $scheme == https && $effective_port == 80 ]]; then
  echo 'Warning: HTTPS is enabled. This will use https://...:80. For standard HTTPS use --port 443.' >&2
fi

# Unit directives are not shell expressions. Preserve spaces and escape
# systemd specifiers. Reject control characters and ambiguous quoting.
for path in "$app" "$node"; do
  [[ ! $path =~ [[:cntrl:]] && $path != *\\* && $path != *\"* && $path != *'$'* ]] || fail 'Unsupported character in the app or Node path.'
done
render_unit() {
  cat <<UNIT
$marker
[Unit]
Description=Kickerboard tournament server
Wants=network-online.target
After=network-online.target

[Service]
Type=exec
# Kickerboard endpoint at install: $scheme $effective_port
User=$account
Environment=KICKERBOARD_SERVICE=1
UNIT
  if [[ -n $port ]]; then echo "Environment=PORT=$effective_port"; fi
  if (( effective_port < 1024 )); then
    echo 'AmbientCapabilities=CAP_NET_BIND_SERVICE'
    echo 'CapabilityBoundingSet=CAP_NET_BIND_SERVICE'
  fi
  cat <<UNIT
WorkingDirectory=${app//%/%%}
ExecStart="${node//%/%%}" server.ts
Restart=on-failure
RestartSec=5s
KillMode=mixed
TimeoutStopSec=30s
UMask=0077
NoNewPrivileges=yes
# Older Kickerboard releases print the private admin URL at startup.
StandardOutput=null
StandardError=journal

[Install]
WantedBy=multi-user.target
UNIT
}

if [[ $mode == --dry-run ]]; then render_unit; exit 0; fi
check_system
printf 'Installing %s for %s in %s with Node.js %s (%s port %s)\n' "$service" "$account" "$app" "$version" "$scheme" "$effective_port"
render_unit | "${privileged[@]}" install -o root -g root -m 0644 /dev/stdin "$unit"
"${privileged[@]}" systemctl daemon-reload
"${privileged[@]}" systemctl enable "$service"
# Restart also starts a previously inactive unit and applies changes on a rerun.
"${privileged[@]}" systemctl restart "$service" || fail "Start failed. Check sudo journalctl -u $service -n 50."
sleep 2
systemctl is-active --quiet "$service" || fail "Service is not active. Check sudo journalctl -u $service -n 50."
echo 'Kickerboard is running and enabled at boot.'
mdns_unit=${unit%/*}/kickerboard-mdns.service
if [[ -r $mdns_unit && $scheme == http ]] && systemctl is-active --quiet kickerboard-mdns.service; then
  alias_name=$(awk '$1 == "ExecStart=/usr/local/libexec/kickerboard-mdns" {print $3; exit}' "$mdns_unit")
  if [[ $alias_name =~ ^[a-z0-9-]+\.local$ ]]; then
    suffix=":$effective_port"
    if [[ $effective_port == 80 ]]; then suffix=''; fi
    echo "Avahi: http://$alias_name$suffix"
  fi
fi
echo 'Status: systemctl status kickerboard.service'
echo 'Run this script with --admin-url to display the private link.'
