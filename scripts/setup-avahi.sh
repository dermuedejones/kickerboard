#!/usr/bin/env bash
# Publish a second .local name for the selected adapter on Raspberry Pi OS / Debian.
set -euo pipefail
export LC_ALL=C
service=kickerboard-mdns.service
unit=/etc/systemd/system/$service
worker=/usr/local/libexec/kickerboard-mdns
marker='# Managed by Kickerboard setup-avahi.sh'
fail() { printf 'Kickerboard: %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
  bash setup-avahi.sh [--interface wlan0] [--name kickerboard.local] [--dry-run]
  bash setup-avahi.sh --status
  bash setup-avahi.sh --uninstall
  --interface DEVICE  Adapter supplying the IPv4 address (default wlan0)
  --name NAME         Short label or label.local (default kickerboard.local)
  --dry-run           Preview the address and unit without changing the system
  --status            Check the installed service and resolve its actual alias
  --uninstall         Remove only the Kickerboard mDNS service and its helper
Installation uses sudo and offers to install missing Debian packages.
The alias follows this interface's IPv4 address on Avahi-enabled networks.
The system hostname, router, Kickerboard settings and TLS files are unchanged.
HELP
}

# These two functions also form the unprivileged systemd worker.
ipv4() {
  ip -o -4 addr show dev "$1" scope global up 2>/dev/null |
    awk '$3 == "inet" && !/ (deprecated|tentative|dadfailed) / && !found {
      split($4, a, "/"); print a[1]; found=1
    }'
}
publish() {
  local device=$1 name=$2 address line fd pid
  address=$(ipv4 "$device") || address=''
  if [[ -z $address ]]; then
    echo "Waiting for IPv4 on $device."
    until address=$(ipv4 "$device") && [[ -n $address ]]; do sleep 10; done
  fi
  # -R leaves the Pi's existing reverse mapping alone. Keep the publication
  # alive only while this adapter has exactly the selected address.
  exec {fd}< <(exec avahi-publish -a -R "$name" "$address" 2>&1)
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
  trap 'exit 0' TERM INT
  while :; do
    if IFS= read -r -t 10 -u "$fd" line; then
      echo "$line"
      # Never accept an automatically renamed alias after a collision.
      if [[ $line != "Established under name '$name'" ]]; then exit 1; fi
      echo "$name -> $address ($device)"
    elif (( $? <= 128 )); then
      echo "Avahi publisher exited." >&2
      exit 1
    fi
    if [[ $(ipv4 "$device" || true) != "$address" ]]; then
      echo "Address changed on $device. Withdrawing $name."
      exit 0 # systemd starts a fresh publisher, including after a DHCP change
    fi
  done
}
render_worker() {
  printf '%s\n' '#!/bin/bash' "$marker" 'set -euo pipefail' 'export LC_ALL=C'
  declare -f ipv4 publish
  echo 'publish "$@"'
}
render_unit() {
  cat <<UNIT
$marker
[Unit]
Description=Kickerboard mDNS alias $name via $device
Wants=network-online.target avahi-daemon.service
After=network-online.target avahi-daemon.service

[Service]
Type=exec
ExecStart=$worker $device $name
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
Restart=always
RestartSec=5s

[Install]
WantedBy=multi-user.target
UNIT
}

device=wlan0
name=kickerboard.local
mode=install
custom=0
while (($#)); do
  case $1 in
    --interface|--name)
      [[ -n ${2:-} ]] || fail "Missing value for $1."
      if [[ $1 == --name ]]; then name=$2; else device=$2; fi
      custom=1
      shift 2 ;;
    --dry-run|--status|--uninstall)
      [[ $mode == install ]] || fail 'Choose only one action.'
      mode=$1
      shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unknown option $1. See --help." ;;
  esac
done
if [[ $mode == --uninstall || $mode == --status ]]; then
  (( custom == 0 )) || fail "$mode uses the installed settings. Omit --name and --interface."
fi
name=${name,,}
label=${name%.local}
[[ $label =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ && $label != localhost ]] || fail 'Use one DNS label, for example kickerboard.local.'
name=$label.local
[[ $device =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$ && $device != lo ]] || fail 'Use an interface name such as wlan0.'
if [[ $mode == install || $mode == --dry-run ]]; then
  machine=$(hostname -s)
  [[ ${machine,,} != "$label" ]] || fail 'Choose an alias different from the system hostname with --name.'
fi
check_address() {
  command -v ip >/dev/null || fail 'Install iproute2 with sudo apt-get install iproute2.'
  address=$(ipv4 "$device") || address=''
  [[ -n $address ]] || fail "No active IPv4 address on $device. Check ip -br -4 addr and use --interface DEVICE."
}
if [[ $mode == --dry-run ]]; then
  check_address
  echo "# $name -> $address ($device)"
  render_unit
  exit 0
fi

[[ -d /run/systemd/system ]] && command -v systemctl >/dev/null || fail 'A running systemd is required. Try --dry-run.'
privileged=()
if (( EUID != 0 )) && [[ $mode != --status ]]; then
  command -v sudo >/dev/null || fail 'Install sudo or run as root.'
  privileged=(sudo)
fi
# Do not replace an administrator's service or helper, even on uninstall.
for file in "$unit" "$worker"; do
  [[ ! -L $file ]] || fail "Refusing to modify a symlink at $file."
  if [[ -e $file ]]; then
    [[ -f $file ]] && head -n 2 "$file" | grep -Fxq "$marker" || fail "Unmanaged file at $file."
  fi
done
if [[ $mode == --uninstall ]]; then
  if [[ -e $unit ]]; then
    "${privileged[@]}" systemctl disable --now "$service"
    "${privileged[@]}" rm -- "$unit"
    "${privileged[@]}" systemctl daemon-reload
  fi
  if [[ -e $worker ]]; then "${privileged[@]}" rm -- "$worker"; fi
  echo 'Kickerboard mDNS removed. Avahi, Kickerboard and their configuration are unchanged.'
  exit 0
fi

verify_alias() {
  systemctl is-active --quiet "$service" || return 1
  local result
  result=$(avahi-resolve -4 -n "$name" 2>/dev/null) || return 1
  [[ ${result##*[[:space:]]} == "$address" ]] || return 1
  echo "$name -> $address ($device)"
}
if [[ $mode == --status ]]; then
  [[ -f $unit ]] || fail "$service is not installed."
  read -r _ device name < <(grep -F "ExecStart=$worker " "$unit")
  check_address
  verify_alias || fail "Expected $name -> $address. Check sudo journalctl -u $service -n 30."
  exit 0
fi
if [[ ! -e $unit ]]; then
  state=$(systemctl show --property=LoadState --value "$service" || true)
  [[ $state == not-found ]] || fail "Could not confirm $service is unused."
fi
check_address
if [[ -f /etc/avahi/hosts ]] && awk -v alias="$name" 'tolower($2)==alias {found=1} END{exit !found}' /etc/avahi/hosts; then
  fail "$name is already in /etc/avahi/hosts. Choose another --name or remove the old manual entry first."
fi
if ! command -v avahi-publish >/dev/null || ! command -v avahi-resolve >/dev/null || ! dpkg-query -W -f='${db:Status-Status}' avahi-daemon 2>/dev/null | grep -qx installed; then
  echo 'Installing the Debian packages avahi-daemon and avahi-utils.'
  "${privileged[@]}" apt-get install avahi-daemon avahi-utils
fi
"${privileged[@]}" systemctl start avahi-daemon.service
existing=$(avahi-resolve -4 -n "$name" 2>/dev/null || true)
if [[ -n $existing && ${existing##*[[:space:]]} != "$address" ]]; then
  # A rerun may intentionally move our own alias from one adapter to another.
  if [[ ! -f $unit ]] || ! grep -Fq " $name" "$unit" || ! systemctl is-active --quiet "$service"; then
    fail "$name already resolves to a different address. Choose another --name."
  fi
fi
echo "Installing $service for $name -> $address ($device)."
render_worker | "${privileged[@]}" install -D -o root -g root -m 0755 /dev/stdin "$worker"
render_unit | "${privileged[@]}" install -o root -g root -m 0644 /dev/stdin "$unit"
"${privileged[@]}" systemctl daemon-reload
"${privileged[@]}" systemctl enable "$service"
"${privileged[@]}" systemctl restart "$service"
for attempt in 1 2 3; do
  sleep 2
  if verify_alias; then
    echo "From another device try http://$name:3000 (default HTTP settings)."
    echo "For built-in HTTPS use HTTPS_HOST=$name in .env, restart Kickerboard and trust its local CA on each client."
    exit 0
  fi
done
fail "Installed, but could not verify $name -> $address. Check sudo journalctl -u $service -n 30 or run --uninstall."
