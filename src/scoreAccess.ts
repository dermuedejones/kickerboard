import type { Match, Session, Tournament } from './types'
import { outstanding, status } from './schedule'

export function ownOpenGame(m:Match,s:Session) {
  return outstanding(m) && !!s.playerId && (m.a.includes(s.playerId) || m.b.includes(s.playerId))
}
export function canScore(t:Tournament,m:Match,s:Session) {
  if (s.admin) return !!m.score || !!m.scoreRemoved || (!t.finished && status(t,m)==='pending')
  if(!m.extra && t.classic && t.rounds.length>1 && !t.rounds.at(-1)?.matches.some(x=>x.id===m.id)) return false
  return !t.finished && status(t,m)==='pending' && ownOpenGame(m,s)
}
