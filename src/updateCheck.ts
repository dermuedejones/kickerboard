import type { DatabaseSync } from 'node:sqlite'
import { current, getUpdate, isNewer } from './updates.ts'

const interval = 6 * 60 * 60 * 1000
type Result = { available:boolean, latest:string|null }

// Only an active owner's request starts a check. Share the result across
// devices and restarts, invalidating it after an installation or rollback.
export function createUpdateCheck(db:DatabaseSync, fetcher:typeof fetch = fetch) {
  db.exec(`CREATE TABLE IF NOT EXISTS update_checks (
    id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 1,
    version TEXT, checked INTEGER, latest TEXT, manual INTEGER NOT NULL DEFAULT 0
  );
  INSERT OR IGNORE INTO update_checks(id) VALUES(1)`)
  const saved = db.prepare('SELECT * FROM update_checks WHERE id=1').get()!
  let enabled = !!saved.enabled
  let manual = !!saved.manual
  let checked = saved.version === current ? Number(saved.checked) : 0
  let latest = saved.version === current && typeof saved.latest === 'string' ? saved.latest : null
  let pending:Promise<void> | undefined
  let revision = 0

  function set(value:boolean) {
    if (enabled === value) return
    db.prepare('UPDATE update_checks SET enabled=? WHERE id=1').run(Number(value))
    enabled = value
    revision++
  }

  function remember(result:Result, byHand = true) {
    const now = Date.now()
    db.prepare('UPDATE update_checks SET version=?, checked=?, latest=?, manual=? WHERE id=1')
      .run(current,now,result.latest,Number(byHand))
    manual = byHand
    latest = result.latest
    checked = now
    revision++
  }

  async function check() {
    const start = revision
    // A transient failure should neither clear a known update nor cause
    // continuous retries. A manual check or disabling takes priority.
    const result = await getUpdate(undefined,fetcher).catch(() => null)
    if (start !== revision || !db.isOpen) return
    if (result && 'available' in result) remember(result,false)
    else remember({ available:false, latest },manual)
  }

  async function read(auto:boolean) {
    const elapsed = Date.now() - checked
    if (auto && enabled && (!checked || elapsed < 0 || elapsed >= interval)) {
      pending ??= check().finally(() => { pending = undefined })
      await pending
    }
    const visible = enabled || manual ? latest : null
    return { enabled, available:!!visible && isNewer(visible), latest:visible }
  }
  return { read, set, remember }
}
