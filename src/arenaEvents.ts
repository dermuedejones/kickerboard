import type { Match } from './types.ts'

export type Cue = 'intro'|'goal'|'win'
export type ArenaEvent = {
  cue:Cue
  match:Match
  score?:[number,number]
  side?:'a'|'b'
  preview?:boolean
}
type Table = {
  matches:Match[]
  first?:Match
  live?:{goals:('a'|'b')[],score:[number,number]}
}

export function sameFixture(a?:Match,b?:Match) {
  return a===b || !!a && !!b && a.id===b.id && a.a.join('/')===b.a.join('/') && a.b.join('/')===b.b.join('/')
}

// The schedule and the goal counter arrive independently. Never infer a win
// from a fifth goal, or a new goal from a restored tab's first snapshot.
export function changesAtTable(before:Table, now:Table) {
  const {first,live,matches}=now
  const changed=!sameFixture(first,before.first)
  let result:Match|undefined
  if (matches!==before.matches) {
    const open=new Map(before.matches.filter(m=>!m.score && !m.skipped).map(m=>[m.id,m]))
    for (const m of matches) {
      if (m.score && sameFixture(m,open.get(m.id)) && (!result || (m.playedAt??0)>=(result.playedAt??0))) result=m
    }
  }
  const intro=first && changed && !live?.goals.length && !before.matches.some(m=>m.id===first.id && m.score)
    ? first : undefined
  const prior=before.live
  const counted=!changed && prior && live && live.goals.length>prior.goals.length
  const undo=!changed && !!live && !!prior && live.goals.length<prior.goals.length
  let event:ArenaEvent|undefined
  if (result?.score) event={cue:'win',match:result,score:result.score,side:result.score[0]===5?'a':'b'}
  else if (counted && first) event={cue:'goal',match:first,score:live.score,side:live.goals.at(-1)}
  return {event,intro,undo,changed}
}
