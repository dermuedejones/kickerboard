import type { DatabaseSync } from 'node:sqlite'
import { queued } from './schedule.ts'
import { canRecord } from './scoreAccess.ts'
import type { ScoreChange, Session, State, Tournament } from './types.ts'

export class LiveGoalError extends Error {
  status:number
  constructor(status:number,message:string) {
    super(message)
    this.status = status
  }
}

type Counter = { tournamentId:string, matchId:string, lineup:string, goals:string, revision:number }
type Lineup = [string[],string[]]

function scoreOf(goals:string) {
  const a = [...goals].filter(team=>team==='a').length
  return [a, goals.length - a]
}

function stale():never {
  throw new LiveGoalError(409,'Der Spielstand oder die Partie hat sich geändert. Bitte prüfe die Live-Anzeige.')
}

// Keep tentative goals out of the results, Elo, state version and queue refill.
// Each replacement gets a fresh revision, even if the same game later returns.
export function createLiveGoals(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS live_goals (
    revision INTEGER PRIMARY KEY AUTOINCREMENT, tournamentId TEXT UNIQUE NOT NULL,
    matchId TEXT NOT NULL, lineup TEXT NOT NULL, goals TEXT NOT NULL
  )`)
  const all = db.prepare('SELECT * FROM live_goals')
  // Every queue head gets a counter, even before anyone starts scoring.
  const active = db.prepare("SELECT COUNT(*) AS matches FROM live_goals WHERE goals <> ''")
  const find = db.prepare('SELECT * FROM live_goals WHERE tournamentId = ?')
  const reset = db.prepare(`INSERT OR REPLACE INTO live_goals (tournamentId, matchId, lineup, goals) VALUES (?, ?, ?, '')`)
  const remove = db.prepare('DELETE FROM live_goals WHERE tournamentId = ?')
  const replace = db.prepare(`INSERT OR REPLACE INTO live_goals (tournamentId, matchId, lineup, goals)
    SELECT tournamentId, matchId, lineup, ? FROM live_goals WHERE tournamentId = ? AND revision = ?
    RETURNING revision`)

  // Called in the same transaction as the schedule write. A score reset,
  // pause, redraw or table change must never revive an earlier goal sequence.
  function sync(state:State) {
    const previous = new Map((all.all() as Counter[]).map(row=>[row.tournamentId,row]))
    for (const t of state.tournaments) {
      if (t.finished) continue
      const current = queued(t)[0]
      if (!current) continue
      const row = previous.get(t.id)
      const lineup = JSON.stringify([current.a,current.b])
      if (current.id!==row?.matchId || lineup!==row.lineup) reset.run(t.id,current.id,lineup)
      previous.delete(t.id)
    }
    for (const id of previous.keys()) remove.run(id)
  }

  function read(tournamentId:string) {
    const row = find.get(tournamentId) as Counter|undefined
    const lineup:Lineup|null = row ? JSON.parse(row.lineup) : null
    return {matchId:row?.matchId ?? null,lineup,goals:row ? [...row.goals] : [],revision:row?.revision ?? 0}
  }

  function change(t:Tournament, session:Session, body:Record<string,unknown>) {
    const tournamentId = t.id
    const {action,revision,matchId} = body ?? {}
    if ((action!=='a' && action!=='b' && action!=='undo') || typeof matchId!=='string' || !Number.isSafeInteger(revision)) {
      throw new LiveGoalError(400,'Ungültige Eingabe für den Live-Spielstand.')
    }
    const row = find.get(tournamentId) as Counter|undefined
    if (!row || row.matchId!==matchId || row.revision!==revision) stale()
    const lineup:Lineup = JSON.parse(row.lineup)
    if (!canRecord(t,session,...lineup)) {
      throw new LiveGoalError(403,'Du darfst für dieses Spiel keine Tore eintragen.')
    }
    if (action==='undo' && !row.goals) throw new LiveGoalError(409,'Es gibt kein Tor zum Zurücknehmen.')
    if (action!=='undo' && scoreOf(row.goals).includes(5)) {
      throw new LiveGoalError(409,'Das Spiel ist entschieden. Bitte bestätige das Ergebnis oder nimm das letzte Tor zurück.')
    }
    const goals = action==='undo' ? row.goals.slice(0,-1) : row.goals + action
    const updated = replace.get(goals,tournamentId,row.revision)
    if (!updated) stale()
    return {matchId,lineup,goals:[...goals],revision:updated.revision}
  }

  // Check again under the score transaction's write lock before advancing.
  // Quick entry is still available when there are no live goals for this match.
  function confirm({tournamentId,match,score,liveRevision}:ScoreChange) {
    const row = find.get(tournamentId) as Counter|undefined
    if (liveRevision===undefined) {
      if (row?.matchId===match.id && row.goals) {
        throw new LiveGoalError(409,'Für diese Partie läuft die Live-Zählung. Bitte bestätige den Endstand dort.')
      }
      return
    }
    if (!row || row.matchId!==match.id || liveRevision!==row.revision || !score) stale()
    const [a,b] = scoreOf(row.goals)
    if (score[0]!==a || score[1]!==b) stale()
  }
  function activeMatches() {
    return active.get()!.matches as number
  }

  return {sync,read,change,confirm,activeMatches}
}
