import { rankings } from './elo.ts'
import { realTournaments } from './seed.ts'
import type { Match, State } from './types.ts'

type Result = { time:number, scored:number, conceded:number, won:boolean }

function record() {
  return { played:0, wins:0, goalsFor:0, goalsAgainst:0 }
}

export function playerStats(data:State, id:string, tournamentId = '') {
  const selected = data.tournaments.find(t => t.id === tournamentId)
  const cups = selected ? [selected] : realTournaments(data.tournaments)
  const matches:Match[] = []
  const history:Result[] = []
  const partners = new Map<string, { id:string, played:number, wins:number }>()
  const single = record()
  const double = record()

  // Tournaments are stored newest first, rounds and matches oldest first.
  // The round date and stable draw order also cover imports without playedAt.
  for (const cup of cups.toReversed()) {
    for (const round of cup.rounds) {
      const date = Date.parse(round.date)
      for (const match of round.matches) {
        const { a, b, score } = match
        if (!score || !score.every(Number.isInteger) || Math.max(...score) !== 5 ||
            Math.min(...score) < 0 || score[0] === score[1]) continue
        matches.push(match)
        const side = a.includes(id) ? a : b.includes(id) ? b : null
        if (!side) continue
        const scored = side === a ? score[0] : score[1]
        const conceded = side === a ? score[1] : score[0]
        const won = scored === 5
        history.push({ time:match.playedAt ?? date, scored, conceded, won })
        const format = side.length === 1 ? single : double
        format.played++
        format.wins += Number(won)
        format.goalsFor += scored
        format.goalsAgainst += conceded
        const partner = side.find(member => member !== id)
        if (partner) {
          const pair = partners.get(partner) ?? { id:partner, played:0, wins:0 }
          pair.played++
          pair.wins += Number(won)
          partners.set(partner, pair)
        }
      }
    }
  }
  const partner = [...partners.values()].sort((a,b) => b.played - a.played || b.wins - a.wins)[0]
  history.sort((a,b) => a.time - b.time)
  const last = history.at(-1)
  let streak = 0
  for (let i = history.length - 1; i >= 0 && history[i].won === last?.won; i--) streak++

  // All opponents' games affect Elo. The split and the partner record only
  // need the player's own results, so no additional simulation is needed.
  const method = selected?.scoring?.mode ?? 'elo'
  const settings = selected?.scoring?.elo ?? data.settings
  const row = rankings(matches, settings, 'all', [id], method).find(r => r.id === id)!
  return { row, method, single, double, partner, streak, recent:history.slice(-5) }
}
