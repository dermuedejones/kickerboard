import { createHash } from 'node:crypto'
import {
  chmodSync, closeSync, constants, copyFileSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readFileSync, readdirSync, readSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

class BackupError extends Error {}
const info = (path: string) => lstatSync(path, { throwIfNoEntry: false })
const manifestName = 'manifest.json'

function syncDirectory(path: string) {
  // Windows does not support opening a directory for fsync via node:fs.
  if (process.platform === 'win32') return
  const fd = openSync(path, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

// Check every component before creating a missing parent. Recursive mkdir alone
// would follow a link at e.g. <installation>/backups.
function directory(path: string, create = false) {
  const parent = dirname(path)
  if (parent !== path) directory(parent, create)
  const existing = info(path)
  if (!existing && create) {
    mkdirSync(path, { mode: 0o700 })
    syncDirectory(parent)
  } else if (!existing?.isDirectory()) {
    throw new BackupError('Ein benötigter Ordner fehlt oder ist eine Verknüpfung.')
  }
}

function paths(root: string, backup: string) {
  if (!isAbsolute(root) || !isAbsolute(backup)) throw new BackupError('Für die Sicherung sind absolute Pfade erforderlich.')
  root = resolve(root)
  backup = resolve(backup)
  const first = relative(root, backup).split(sep)[0].toLowerCase()
  const back = relative(backup, root)
  if (['', 'data', '.env'].includes(first) || (!isAbsolute(back) && back !== '..' && !back.startsWith('..' + sep))) {
    throw new BackupError('Der Sicherungsordner darf den Datenordner nicht überschneiden.')
  }
  directory(root)
  return { root, backup }
}

function file(path: string) {
  const entry = info(path)
  if (!entry?.isFile()) throw new BackupError('Eine benötigte Datei fehlt oder ist eine Verknüpfung.')
  return entry
}

function copyPrivate(from: string, to: string) {
  file(from)
  copyFileSync(from, to, constants.COPYFILE_EXCL)
  chmodSync(to, 0o600)
  const fd = openSync(to, 'r+')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function checkDatabase(source: string, staged: string) {
  const dbPath = join(staged, 'data', 'kicker.sqlite')
  if (file(dbPath).size < 100) throw new BackupError('Die gesicherte Datenbank ist leer oder unvollständig.')
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const rows = db.prepare('PRAGMA quick_check').all()
      if (rows.length !== 1 || rows[0].quick_check !== 'ok') throw new Error()
    } finally { db.close() }
  } catch {
    throw new BackupError('Die SQLite-Prüfung der Sicherung ist fehlgeschlagen.')
  }
  // SQLite can create WAL sidecars or refresh its shared-memory index even
  // during a read-only check. Keep the offline snapshot byte-for-byte.
  for (const suffix of ['-wal', '-shm']) {
    const original = join(source, 'data', 'kicker.sqlite' + suffix)
    if (suffix === '-wal' && info(original)) continue
    if (info(dbPath + suffix)) unlinkSync(dbPath + suffix)
    if (info(original)) copyPrivate(original, dbPath + suffix)
  }
}

// No paths from a manifest are used for I/O. Only data/ and .env are copied.
function stage(source: string, target: string) {
  const entries: string[][] = []
  const buffer = Buffer.alloc(256 * 1024)
  function copy(name: string) {
    const from = join(source, name)
    const to = join(target, name)
    if (info(from)?.isDirectory()) {
      mkdirSync(to, { mode: 0o700 })
      entries.push([name])
      for (const item of readdirSync(from).sort()) copy(name + '/' + item)
      syncDirectory(to)
      return
    }
    copyPrivate(from, to)
    const fd = openSync(to, 'r')
    const hash = createHash('sha256')
    try {
      let n
      while ((n = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, n))
    } finally { closeSync(fd) }
    entries.push([name, hash.digest('hex')])
  }
  if (!info(join(source, 'data'))?.isDirectory()) throw new BackupError('Der Datenordner fehlt oder ist eine Verknüpfung.')
  copy('data')
  if (info(join(source, '.env'))) {
    file(join(source, '.env'))
    copy('.env')
  }
  checkDatabase(source, target)
  syncDirectory(join(target, 'data'))
  syncDirectory(target)
  return JSON.stringify({ format: 'kickerboard-offline-1', entries })
}

function cleanup(path?: string) {
  if (!path) return
  try { rmSync(path, { recursive: true, force: true }) } catch { /* Preserve the original failure. */ }
}

// Both operations require a stopped server. Only a verified, complete backup
// is published under the final directory name.
export function backupData(installation: string, destination: string): void {
  let temporary: string | undefined
  try {
    const { root, backup } = paths(installation, destination)
    directory(dirname(backup), true)
    if (info(backup)) throw new BackupError('Der Sicherungsordner ist bereits vorhanden.')
    temporary = mkdtempSync(join(dirname(backup), '.kickerboard-backup-'))
    const manifest = stage(root, temporary)
    writeFileSync(join(temporary, manifestName), manifest, { flag: 'wx', mode: 0o600, flush: true })
    syncDirectory(temporary)
    renameSync(temporary, backup)
    temporary = undefined
    syncDirectory(dirname(backup))
  } catch (error) {
    cleanup(temporary)
    if (error instanceof BackupError) throw error
    throw new BackupError('Sicherung fehlgeschlagen. Prüfe Speicherplatz und Schreibrechte.')
  }
}

export function restoreData(installation: string, source: string): void {
  let temporary: string | undefined
  try {
    const { root, backup } = paths(installation, source)
    directory(backup)
    const manifest = join(backup, manifestName)
    const size = file(manifest).size
    const data = join(root, 'data')
    const env = join(root, '.env')
    if (info(data)) directory(data)
    if (info(env)) file(env)
    const workspace = join(root, '.kickerboard')
    directory(workspace, true)
    const displaced = mkdtempSync(join(workspace, 'rollback-'))
    temporary = displaced
    const staged = join(displaced, 'original')
    mkdirSync(staged, { mode: 0o700 })
    const expected = stage(backup, staged)
    if (size !== Buffer.byteLength(expected) || readFileSync(manifest, 'utf8') !== expected) {
      throw new BackupError('Die Sicherung ist unvollständig oder wurde verändert. Die Wiederherstellung wurde abgebrochen.')
    }
    // From here on, never remove the displaced files. A retry works even if
    // power failed between any two renames and data/ or .env is absent.
    temporary = undefined
    syncDirectory(workspace)
    for (const name of ['data', '.env']) {
      const live = join(root, name)
      const ready = join(staged, name)
      if (info(live)) renameSync(live, join(displaced, name))
      syncDirectory(displaced)
      if (info(ready)) renameSync(ready, live)
      syncDirectory(root)
    }
    rmdirSync(staged)
  } catch (error) {
    cleanup(temporary)
    if (error instanceof BackupError) throw error
    throw new BackupError('Wiederherstellung fehlgeschlagen. Prüfe Speicherplatz und Schreibrechte und versuche es erneut.')
  }
}
