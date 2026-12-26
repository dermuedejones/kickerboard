import { stageName } from './classic'
import type { Tournament, Match } from './types'

export function scoreLocation(t:Tournament,match:Match) {
  if (match.extra) {
    const index = t.extraGames?.findIndex(m=>m.id===match.id) ?? -1
    const roundId = t.extraGames?.[index]?.roundId
    return {round:t.rounds.find(r=>r.id===roundId), label:'Zusatzspiel Z'+(index+1)}
  }
  const index = t.rounds.findIndex(r=>r.matches.some(m=>m.id===match.id))
  const round = t.rounds[index]
  const offset = t.rounds.slice(0,index).reduce((sum,r)=>sum+r.matches.length,0)
  const local = round.matches.findIndex(m=>m.id===match.id) + 1
  const number = t.classic ? offset+local : local + (offset ? ' (#'+(offset+local)+')' : '')
  return {round,label:stageName(t,index)+' · Spiel '+number}
}
