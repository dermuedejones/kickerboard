import assert from 'node:assert/strict'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { backupData, restoreData } from '../src/updateBackup.ts'

function setup(t: TestContext, wal = false) {
  const tmp = mkdtempSync(join(realpathSync(tmpdir()), 'kickerboard-backup-test-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'app')
  const data = join(root, 'data')
  const env = join(root, '.env')
  const backup = join(root, 'backups', '2026', 'snapshot')
  mkdirSync(join(data, 'https'), { recursive: true })
  mkdirSync(join(data, 'uploads', 'empty'), { recursive: true })
  writeFileSync(join(data, 'uploads', 'photo.jpg'), Buffer.alloc(300_000, 137))
  writeFileSync(join(data, 'https', 'Kickerboard-CA.key'), 'test-ca')
  writeFileSync(join(data, 'admin.key'), 'test-admin')
  writeFileSync(join(root, 'unrelated.txt'), 'untouched')
  const db = new DatabaseSync(join(data, 'kicker.sqlite'))
  if (wal) db.exec('PRAGMA journal_mode = WAL')
  db.exec("CREATE TABLE state (value TEXT); INSERT INTO state VALUES ('original')")
  db.close()
  return { tmp, root, data, env, backup }
}

function state(data: string) {
  const db = new DatabaseSync(join(data, 'kicker.sqlite'), { readOnly: true })
  try { return db.prepare('SELECT value FROM state').get()?.value } finally { db.close() }
}

test('a complete private offline snapshot restores the original installation and retains displaced files', t => {
  const { root, data, env, backup } = setup(t)
  writeFileSync(env, 'PORT=3008\r\n')
  backupData(root, backup)
  assert.deepEqual(readdirSync(backup).sort(), ['.env', 'data', 'manifest.json'])
  const saved = join(backup, 'data')
  assert.equal(state(saved), 'original')
  assert.ok(statSync(join(saved, 'uploads', 'empty')).isDirectory())
  assert.equal(readFileSync(join(saved, 'https', 'Kickerboard-CA.key'), 'utf8'), 'test-ca')
  if (process.platform !== 'win32') {
    for (const path of [backup, saved, join(saved, 'https'), join(saved, 'admin.key'), join(backup, '.env')]) {
      assert.equal(statSync(path).mode & 0o077, 0)
    }
  }
  const db = new DatabaseSync(join(data, 'kicker.sqlite'))
  db.exec("UPDATE state SET value = 'candidate'")
  db.close()
  writeFileSync(join(data, 'candidate-only.txt'), 'extra')
  writeFileSync(join(data, 'admin.key'), 'other-admin')
  unlinkSync(join(data, 'uploads', 'photo.jpg'))
  writeFileSync(env, 'PORT=3009')
  assert.throws(() => backupData(root, backup), /bereits vorhanden/)
  restoreData(root, backup)
  assert.equal(state(data), 'original')
  assert.equal(readFileSync(env, 'utf8'), 'PORT=3008\r\n')
  assert.equal(readFileSync(join(data, 'admin.key'), 'utf8'), 'test-admin')
  assert.deepEqual(readFileSync(join(data, 'uploads', 'photo.jpg')), Buffer.alloc(300_000, 137))
  assert.equal(existsSync(join(data, 'candidate-only.txt')), false)
  assert.equal(readFileSync(join(root, 'unrelated.txt'), 'utf8'), 'untouched')
  const workspace = join(root, '.kickerboard')
  const displaced = join(workspace, readdirSync(workspace).find(name => name.startsWith('rollback-'))!)
  assert.equal(state(join(displaced, 'data')), 'candidate')
  assert.equal(readFileSync(join(displaced, 'data', 'candidate-only.txt'), 'utf8'), 'extra')
  assert.equal(readFileSync(join(displaced, '.env'), 'utf8'), 'PORT=3009')
  assert.equal(state(saved), 'original')
})

test('rollback tolerates missing live paths and retries, preserving WAL mode and an originally absent .env', t => {
  const { tmp, root, data, env, backup } = setup(t, true)
  const files = readdirSync(data).sort()
  backupData(root, backup)
  assert.deepEqual(readdirSync(join(backup, 'data')).sort(), files)
  renameSync(data, join(tmp, 'interrupted'))
  writeFileSync(env, 'CANDIDATE=1')
  restoreData(root, backup)
  assert.equal(existsSync(env), false)
  assert.deepEqual(readdirSync(data).sort(), files)
  assert.equal(state(data), 'original')
  restoreData(root, backup)
  assert.equal(state(data), 'original')
  assert.equal(state(join(tmp, 'interrupted')), 'original')
  assert.deepEqual(readdirSync(join(backup, 'data')).sort(), files)
})

test('missing or corrupt SQLite files and overlapping locations never produce a backup', t => {
  const { root, backup, data } = setup(t)
  assert.throws(() => backupData(root, join(data, 'backup')), /überschneiden/)
  assert.throws(() => backupData(root, 'relative'), /absolute/)
  const db = join(data, 'kicker.sqlite')
  unlinkSync(db)
  assert.throws(() => backupData(root, backup), /Datei fehlt/)
  writeFileSync(db, '')
  assert.throws(() => backupData(root, backup), /leer/)
  writeFileSync(db, Buffer.alloc(500, 33))
  assert.throws(() => backupData(root, backup), /SQLite-Prüfung/)
  assert.equal(existsSync(backup), false)
  assert.equal(statSync(db).size, 500)
})

test('missing secrets, changed files and even a valid but altered database fail before replacing live data', t => {
  const { root, data, env, backup } = setup(t)
  writeFileSync(env, 'BEFORE=1')
  backupData(root, backup)
  writeFileSync(env, 'AFTER=1')
  const compare = () => {
    assert.throws(() => restoreData(root, backup), /unvollständig oder wurde verändert/)
    assert.equal(state(data), 'original')
    assert.equal(readFileSync(env, 'utf8'), 'AFTER=1')
  }
  unlinkSync(join(backup, '.env'))
  compare()
  writeFileSync(join(backup, '.env'), 'BEFORE=1')
  const photo = join(backup, 'data', 'uploads', 'photo.jpg')
  writeFileSync(photo, Buffer.alloc(300_000, 138))
  compare()
  writeFileSync(photo, Buffer.alloc(300_000, 137))
  const db = new DatabaseSync(join(backup, 'data', 'kicker.sqlite'))
  db.exec("UPDATE state SET value = 'changed'")
  db.close()
  compare()
})

test('links inside data, .env, a backup parent or the snapshot cannot redirect copying', { skip: process.platform === 'win32' }, t => {
  const { tmp, root, data, env, backup } = setup(t)
  const outside = join(tmp, 'outside')
  mkdirSync(outside)
  const path = join(root, 'backups')
  symlinkSync(outside, path)
  assert.throws(() => backupData(root, backup), /Verknüpfung/)
  assert.deepEqual(readdirSync(outside), [])
  unlinkSync(path)
  const extra = join(data, 'uploads', 'outside')
  symlinkSync(outside, extra)
  assert.throws(() => backupData(root, backup), /Verknüpfung/)
  unlinkSync(extra)
  symlinkSync(join(root, 'unrelated.txt'), env)
  assert.throws(() => backupData(root, backup), /Verknüpfung/)
  unlinkSync(env)
  backupData(root, backup)
  const workspace = join(root, '.kickerboard')
  symlinkSync(outside, workspace)
  assert.throws(() => restoreData(root, backup), /Verknüpfung/)
  assert.deepEqual(readdirSync(outside), [])
  unlinkSync(workspace)
  const key = join(backup, 'data', 'admin.key')
  unlinkSync(key)
  symlinkSync(join(data, 'admin.key'), key)
  assert.throws(() => restoreData(root, backup), /Verknüpfung/)
  assert.equal(state(data), 'original')
})
