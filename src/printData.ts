import { classicWinner, groupTable, stageName } from './classic.ts'
import { status } from './schedule.ts'
import type { Match, Tournament } from './types.ts'

const labels = {
  played:'Gespielt', pending:'Offen', postponed:'Verschoben',
  skipped:'Übersprungen', cancelled:'Abgesagt', removed:'Ergebnis entfernt',
}
const groupName = (index:number) => 'Gruppe ' + String.fromCharCode(65 + index)

export type PrintGame = {
  match:Match
  number:string
  stage:string
  date:string
  state:ReturnType<typeof status>
  status:string
}

// Keep the numbers from "Alle Spiele" independent of the current queue order.
// The stage and date refer to the draw, even when a score was entered later.
export function printGames(t:Tournament):PrintGame[] {
  const games:PrintGame[] = []
  const groups = new Map(t.classic?.groups?.flatMap((group,i) =>
    group.flat().map(id => [id,groupName(i)] as const)))
  function add(match:Match, number:string, stage:string, date:string) {
    const state = status(t,match)
    games.push({match,number,stage,date,state,status:labels[state]})
  }
  t.rounds.forEach((round,i) => {
    const stage = stageName(t,i)
    for (const match of round.matches) {
      const group = i === 0 ? groups.get(match.a[0]) : undefined
      add(match,'#'+(games.length+1),group ?? stage,round.date)
    }
  })
  t.extraGames?.forEach((match,i) => add(match,'Z'+(i+1),'Zusatzspiel',match.date))
  return games
}

export function printTournament(t:Tournament) {
  const games = printGames(t)
  let played = 0, open = 0, goals = 0
  for (const {match,state} of games) {
    if (match.score) {
      played++
      goals += match.score[0] + match.score[1]
    } else if (state === 'pending' || state === 'postponed') open++
  }
  const groups = t.classic?.groups?.map((_,i) => ({name:groupName(i), rows:groupTable(t,i)})) ?? []
  return {games,played,open,goals,groups,winner:classicWinner(t)}
}
