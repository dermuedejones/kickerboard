import { aggregateEncounters, encounterKey, type Encounter } from './encounters'
import { demoId, realTournaments } from './seed'
import { games, useApp } from './ui'
import type { Match, State } from './types'

// All open games share one history per state snapshot. Incoming corrections,
// deletions and profile changes replace the snapshot and invalidate both maps.
function buildIndex(data:State) {
  const index = (matches:Match[]) => new Map(aggregateEncounters(matches,data.players).map(e => [e.key,e]))
  const demo = data.tournaments.find(t=>t.id===demoId)
  const examples = demo ? games(demo) : []
  return {
    demoGames:new Set(examples.map(m=>m.id)),
    demo:index(examples),
    real:index(realTournaments(data.tournaments).flatMap(games)),
  }
}

const cache = new WeakMap<State,ReturnType<typeof buildIndex>>()

export function useEncounter(match:Pick<Match,'a'|'b'> & Partial<Pick<Match,'id'>>, tournamentId?:string):Encounter|undefined {
  const {data} = useApp()
  if (!match.a.length || !match.b.length) return
  let history = cache.get(data)
  if (!history) {
    history = buildIndex(data)
    cache.set(data,history)
  }
  const demo = tournamentId ? tournamentId===demoId : match.id && history.demoGames.has(match.id)
  const entry = (demo ? history.demo : history.real).get(encounterKey(match))
  if (!entry) return
  return entry.a.includes(match.a[0]) ? entry : {
    ...entry, a:entry.b, b:entry.a,
    goals:[entry.goals[1],entry.goals[0]], score:[entry.score[1],entry.score[0]],
  }
}
