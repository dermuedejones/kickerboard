import { gameRounds } from './schedule.ts'
import { rankings, scoringFor } from './elo.ts'
import { realTournaments } from './seed.ts'
import type { Match, RankingMode, State } from './types.ts'

export type StatsFilter = { mode:RankingMode, year:string, until:number }
export const noFilter:StatsFilter = { mode:'all', year:'', until:12 }
type Result = { time:number, scored:number, conceded:number, won:boolean }

function record() {
  return { played:0, wins:0, goalsFor:0, goalsAgainst:0 }
}

function add(game:Result, stats:ReturnType<typeof record>) {
  stats.played++
  stats.wins += Number(game.won)
  stats.goalsFor += game.scored
  stats.goalsAgainst += game.conceded
}

function comparison(id:string) {
  return { id, against:record(), together:record(), recent:[] as Result[] }
}
export type Comparison = ReturnType<typeof comparison>

export function playerStats(data:State, id:string, tournamentId = '', filter = noFilter) {
  const selected = data.tournaments.find(t => t.id === tournamentId)
  const cups = selected ? [selected] : realTournaments(data.tournaments)
  const {mode,year,until} = filter
  const sideSize = mode==='all' ? 0 : mode==='single' ? 1 : 2
  const games:{time:number,match:Match}[] = []
  const history:Result[] = []
  const people = new Map<string, Comparison>()
  const person = (other:string) => {
    if (!people.has(other)) people.set(other,comparison(other))
    return people.get(other)!
  }
  const single = record()
  const double = record()

  // Tournaments are stored newest first, rounds and matches oldest first.
  // The round date and stable draw order also cover imports without playedAt.
  for (const cup of cups.toReversed()) {
    for (const round of gameRounds(cup)) {
      if (year && (!round.date.startsWith(year) || Number(round.date.slice(5,7))>until)) continue
      const date = Date.parse(round.date)
      for (const match of round.matches) {
        const { a, b, score } = match
        if (!score || !score.every(Number.isInteger) || Math.max(...score) !== 5 ||
            Math.min(...score) < 0 || score[0] === score[1]) continue
        if (sideSize && a.length!==sideSize && b.length!==sideSize) continue
        games.push({time:match.playedAt ?? date, match})
      }
    }
  }

  games.sort((a,b)=>a.time-b.time)
  const checkpoints:number[] = []
  for (const [index,{time,match}] of games.entries()) {
    const {a,b} = match
    const side = a.includes(id) ? a : b.includes(id) ? b : null
    if (!side || sideSize && side.length!==sideSize) continue
    const score = match.score!
    const scored = side===a ? score[0] : score[1]
    const conceded = side===a ? score[1] : score[0]
    const game = { time, scored, conceded, won:scored===5 }
    history.push(game)
    checkpoints.push(index+1)
    add(game, side.length===1 ? single : double)
    for (const teammate of side) if (teammate!==id) add(game,person(teammate).together)
    for (const opponent of (side===a ? b : a)) {
      const duel = person(opponent)
      add(game,duel.against)
      duel.recent.push(game)
      if (duel.recent.length>5) duel.recent.shift()
    }
  }

  const comparisons = [...people.values()].sort((a,b)=> b.against.played-a.against.played || b.together.played-a.together.played)
  const pairs = comparisons.filter(p=>p.together.played).sort((a,b)=>
    b.together.played-a.together.played || b.together.wins-a.together.wins)
  const partner = pairs.length ? {id:pairs[0].id, played:pairs[0].together.played, wins:pairs[0].together.wins} : undefined
  // At least two appearances, preferring the larger sample on equal win rates.
  const best = pairs.filter(p=>p.together.played>=2 && p.together.wins>0)
    .sort((a,b)=>b.together.wins*a.together.played-a.together.wins*b.together.played)[0]
  const toughest = comparisons.filter(p=>p.against.played>=2 && p.against.wins<p.against.played)
    .sort((a,b)=>a.against.wins*b.against.played-b.against.wins*a.against.played)[0]
  const last = history.at(-1)
  let streak = 0
  for (let i = history.length - 1; i >= 0 && history[i].won === last?.won; i--) streak++

  // Include other players' results in every Elo calculation, including mixed
  // opposition. Personal filters affect only the player's own side in a game.
  const {method,settings,encounters} = scoringFor(data.settings,selected)
  const matches = games.map(g=>g.match)
  const row = rankings(matches, settings, mode, [id], method, data.players, encounters).find(r=>r.id===id)!
  const timeline = method==='elo' && row.played ? {matches,settings,mode,id,checkpoints,current:row.rating} : null
  return {row,method,single,double,partner,streak,recent:history.slice(-5),comparisons,best,toughest,timeline}
}
