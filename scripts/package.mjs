import { execFileSync } from 'node:child_process'
import {
  cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
if (!existsSync(join(root, 'dist/index.html'))) {
  console.error('Bitte zuerst die App mit „npm run build“ bauen.')
  process.exit(1)
}

const checkNode = `node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)"`
const installHint = 'Bitte Node.js ab Version 24 von https://nodejs.org/ installieren und erneut starten.'
const windows = `@echo off
setlocal
pushd "%~dp0" || exit /b 1
${checkNode} >nul 2>&1
if errorlevel 1 (
  echo ${installHint}
  pause
  exit /b 1
)
node server.ts
if errorlevel 1 pause
popd
`
const unix = `#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! ${checkNode} >/dev/null 2>&1; then
  echo "${installHint}" >&2
  exit 1
fi
exec node server.ts
`

// Always build a new archive outside the source folders. Updating an old ZIP
// in place could leave deleted files or previous user data in the download.
const staging = mkdtempSync(join(root, '.kicker-release-'))
const target = join(staging, 'Kickerboard')
try {
  const files = ['dist', 'src', 'scripts', 'test', 'server.ts', 'Start.ps1', 'index.html', 'tsconfig.json', 'LICENSE']
  files.push(...readdirSync(root).filter(name => /^package.*\.json$/.test(name)))
  for (const optional of ['README.md', 'public']) {
    if (existsSync(join(root, optional))) files.push(optional)
  }
  for (const name of files) {
    cpSync(join(root, name), join(target, name), {
      recursive: true,
      filter(path) {
        const file = basename(path)
        if (file.startsWith('.') || ['data', 'node_modules'].includes(file)
          || /\.(?:sqlite(?:-.*)?|key|pem|pfx|p12|crt|cer)$/i.test(file)) {
          return false
        }
        const info = lstatSync(path)
        return info.isDirectory() || (info.isFile() && (name !== 'test' || file.endsWith('.test.ts') || file.endsWith('.mjs')))
      },
    })
  }
  // Bundle only runtime packages for Web Push and local certificate creation.
  const {packages} = JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8'))
  const copied = new Set()
  function includeRuntime(name, parent='') {
    const nested = parent + '/node_modules/' + name
    const dir = packages[nested] ? nested : 'node_modules/' + name
    if (copied.has(dir)) return
    const manifest = JSON.parse(readFileSync(join(root,dir,'package.json'),'utf8'))
    if (packages[dir]?.version !== manifest.version) throw new Error('Bitte npm ci ausführen.')
    copied.add(dir)
    cpSync(join(root,dir),join(target,dir),{
      recursive:true,
      filter(path) {
        const file = basename(path)
        const info = lstatSync(path)
        if (file.startsWith('.') || info.isSymbolicLink()) return false
        if (info.isDirectory()) return !['test','tests','node_modules'].includes(file) && !(name==='node-forge' && file==='dist')
        return /\.(?:[mc]?js|json)$/i.test(file) || /^(?:licen[sc]e|notice|readme|copying)/i.test(file)
      },
    })
    for (const child of Object.keys(packages[dir].dependencies || {})) includeRuntime(child,dir)
  }
  includeRuntime('web-push')
  includeRuntime('node-forge')
  // Only ready-to-run packages have the complete runtime and managed launcher.
  const {name,version} = JSON.parse(readFileSync(join(target,'package.json'),'utf8'))
  writeFileSync(join(target,'release.json'), JSON.stringify({name,version,format:1})+'\n')
  writeFileSync(join(target, 'Start.cmd'), windows.replaceAll('\n', '\r\n'))
  writeFileSync(join(target, 'Start.sh'), unix, { mode: 0o755 })
  execFileSync('zip', ['-q', '-X', '-r', 'Kickerboard.zip', 'Kickerboard'], { cwd: staging })
  renameSync(join(staging, 'Kickerboard.zip'), join(root, 'Kickerboard.zip'))
  console.log('Kickerboard.zip ist fertig. Entpacken und Start.ps1, Start.cmd oder „sh Start.sh“ ausführen.')
} finally {
  rmSync(staging, { recursive: true, force: true })
}
