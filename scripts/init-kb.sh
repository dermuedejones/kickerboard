#!/usr/bin/env bash
# Install a user-local Kickerboard command. Sourcing also updates this Bash session.
if [[ ${BASH_SOURCE[0]} != "$0" ]]; then
  # Run all installer logic in a separate shell. Leave caller options and traps intact.
  bash "${BASH_SOURCE[0]}" "$@" || return $?
  case " $* " in
    *" --uninstall "*|*" --dry-run "*|*" --help "*|*" -h "*) return 0 ;;
  esac
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) export PATH="$HOME/.local/bin:$PATH" ;;
  esac
  hash -r
  if [[ $(type -t kb) == function ]]; then
    echo 'An existing kb function takes precedence. For the old temporary shortcut, run: unset -f kb' >&2
  elif [[ $(command -v kb) != "$HOME/.local/bin/kb" ]]; then
    echo 'Another kb takes precedence. Check type -a kb or use "$HOME/.local/bin/kb".' >&2
  fi
  return 0
fi

set -euo pipefail
fail() { printf 'Kickerboard: %s\n' "$*" >&2; exit 1; }
usage() {
  cat <<'HELP'
Run as the user who owns Kickerboard, with Node.js 24+ active.
  source scripts/init-kb.sh --install      Install and enable kb in this Bash session
  bash scripts/init-kb.sh [--install]      Install or refresh ~/.local/bin/kb
  bash scripts/init-kb.sh --dry-run        Check paths without changing files
  bash scripts/init-kb.sh --uninstall      Remove only the managed kb command
Options: --dir PATH (Kickerboard folder), --node PATH (Node executable)
An individual download works from the Kickerboard folder as well.
No sudo, server restart or changes to shell startup files are needed.
HELP
}

mode=''
app=''
node=''
while (($#)); do
  case $1 in
    --dir|--node)
      [[ -n ${2:-} ]] || fail "Missing value for $1."
      if [[ $1 == --dir ]]; then app=$2; else node=$2; fi
      shift 2 ;;
    --install|--dry-run|--uninstall)
      [[ -z $mode ]] || fail 'Choose only one action.'
      mode=$1
      shift ;;
    --help|-h) usage; exit 0 ;;
    *) fail "Unknown option $1. See --help." ;;
  esac
done

(( EUID != 0 )) || fail 'Run as the Kickerboard owner without sudo.'
[[ ${HOME:-} == /* && $HOME != / ]] || fail 'A user home directory is required.'
bin=$HOME/.local/bin
target=$bin/kb
marker='# Managed by Kickerboard init-kb.sh'
if [[ -L $target ]]; then fail "Refusing to replace a symlink at $target."; fi
if [[ -e $target ]]; then
  [[ -f $target && -O $target && $(sed -n '2p;2q' "$target") == "$marker" ]] ||
    fail "Another file already exists at $target. Leaving it unchanged."
fi
if [[ $mode == --uninstall ]]; then
  if [[ -f $target ]]; then rm -- "$target"; echo "Removed $target"; else echo 'kb is not installed.'; fi
  exit 0
fi

if [[ -z $app ]]; then
  here=$(dirname -- "$(realpath -e -- "${BASH_SOURCE[0]}")")
  if [[ ${here##*/} == scripts && -f $here/../server.ts ]]; then app=$here/..
  elif [[ -f $here/server.ts ]]; then app=$here
  else app=$PWD
  fi
fi
root=$(realpath -e -- "$app") || fail 'Cannot find the Kickerboard folder. Use --dir PATH.'
if [[ $root =~ ^(.+)/\.kickerboard/versions/[^/]+$ ]]; then root=${BASH_REMATCH[1]}; fi
[[ -f $root/server.ts && -f $root/package.json ]] || fail 'Run from the Kickerboard folder or use --dir PATH.'
if [[ -z $node ]]; then node=$(type -P node || true); fi
[[ -n $node ]] || fail 'Activate Node.js 24+ with fnm or specify --node PATH.'
# Resolve the temporary fnm shell symlink once, independently of future logins.
node=$(realpath -e -- "$node") || fail 'Cannot resolve the Node executable.'
[[ -f $node && -x $node ]] || fail 'Invalid Node executable.'
version=$("$node" --version)
[[ $version =~ ^v([0-9]+)\. && ${BASH_REMATCH[1]} -ge 24 ]] || fail 'Node.js 24 or newer is required.'

# This function is also embedded in the installed command. Follow the same
# active UUID as the server supervisor, including after a rollback.
resolve_cli() {
  "$node" --input-type=module - "$root" <<'JS'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
const root = process.argv[2]
try {
  if (JSON.parse(readFileSync(join(root,'package.json'),'utf8')).name !== 'kickerboard')
    throw Error('This is not a Kickerboard installation. Check the folder or use --dir PATH.')
  const state = join(root,'.kickerboard','state.json')
  const id = existsSync(state) ? JSON.parse(readFileSync(state,'utf8')).active : undefined
  if (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))
    throw Error('Invalid active version.')
  const base = id === undefined ? root : join(root,'.kickerboard','versions',id)
  const cli = join(base,'scripts','kickerboard.mjs')
  if (!existsSync(cli) || !statSync(cli).isFile() || realpathSync(cli) !== cli)
    throw Error('CLI missing or linked outside the active installation. Check the folder and Kickerboard v1.9.5+.')
  console.log(cli)
} catch (error) {
  console.error('Kickerboard: Cannot locate the CLI.',error instanceof SyntaxError ? 'Check package.json and .kickerboard/state.json.' : error.message)
  process.exitCode = 1
}
JS
}

cli=$(resolve_cli)
echo "Kickerboard: $root"
echo "Node.js $version: $node"
echo "CLI: $cli"
if [[ $mode == --dry-run ]]; then echo "Would install $target"; exit 0; fi

umask 077
mkdir -p -- "$bin"
tmp=$(mktemp "$bin/.kb.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
{
  printf '%s\n' '#!/usr/bin/env bash' "$marker" 'set -euo pipefail'
  printf 'root=%q\nnode=%q\n' "$root" "$node"
  declare -f resolve_cli
  cat <<'LAUNCH'
if [[ ! -x $node ]]; then
  echo 'Kickerboard: Node executable moved. Run init-kb.sh again with Node.js 24+ active.' >&2
  exit 1
fi
cli=$(resolve_cli)
exec "$node" "$cli" --dir "$root" "$@"
LAUNCH
} > "$tmp"
bash -n "$tmp"
chmod 700 "$tmp"
mv -fT -- "$tmp" "$target"
trap - EXIT
echo "Installed $target"
echo 'Try: kb status'
case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo 'If kb is not on PATH, run: export PATH="$HOME/.local/bin:$PATH"' ;;
esac
