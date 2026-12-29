import type { Match, Session, Tournament } from './types.ts'
import { canAssist } from './permissions.ts'
import { outstanding, status } from './schedule.ts'

// This only authorizes the initial score and live counter. Corrections and
// late entries still require an active admin session.
export function canRecord(t:Tournament,s:Session,a:string[],b:string[]) {
  return canAssist(s,t,'scoreGames') || (!!s.playerId && (a.includes(s.playerId) || b.includes(s.playerId)))
}

export function ownOpenGame(m:Match,s:Session) {
  return outstanding(m) && !!s.playerId && (m.a.includes(s.playerId) || m.b.includes(s.playerId))
}
export function canScore(t:Tournament,m:Match,s:Session) {
  if (s.admin) return !!m.score || !!m.scoreRemoved || (!t.finished && status(t,m)==='pending')
  if(!m.extra && t.classic && t.rounds.length>1 && !t.rounds.at(-1)?.matches.some(x=>x.id===m.id)) return false
  return !t.finished && status(t,m)==='pending' && canRecord(t,s,m.a,m.b)
}
