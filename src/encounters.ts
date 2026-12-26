import type { EncounterSettings, Match, Player, RankingMode, RankingRow } from './types.ts'

export const encounterDefaults: EncounterSettings = {
  iterations: 1000, start: 100, bonus: 10,
  single: [10, 9, 8, 4, 2],
  double: [10, 9, 8, 4, 2],
}

export function validEncounterSettings(value: unknown): value is EncounterSettings {
  if (!value || typeof value !== 'object') return false
  const { iterations, start, bonus, single, double } = value as EncounterSettings
  const valid = (n: unknown, max: number) => typeof n === 'number' && n >= 0 && n <= max
  const rates = (list: unknown) => Array.isArray(list) && list.length === 5 && [...list].every(n => valid(n,100))
  return Number.isInteger(iterations) && iterations >= 1 && iterations <= 10000 &&
    valid(start,1000000) && valid(bonus,1000000) && rates(single) && rates(double)
}

export type Encounter = {
  key: string
  a: string[]
  b: string[]
  goals: [number, number]
  score: [number, number]
  played: number
  decider?: string
}

// Each player occurs on only one side. Using IDs also keeps a pairing stable
// across renamed players, tournaments and different team or table orientations.
function sides({a, b}: Pick<Match,'a'|'b'>) {
  const left = [...a].sort()
  const right = [...b].sort()
  return left[0] < right[0] ? [left, right] : [right, left]
}

export function encounterKey(match: Pick<Match,'a'|'b'>): string {
  return JSON.stringify(sides(match))
}

const alphabet = new Intl.Collator('de-DE',{ sensitivity:'accent' })
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

// Rebuild from the current results. A correction can change both the winner
// and the transfer rate, and deleting the last game removes the pairing.
export function aggregateEncounters(matches: Match[], players: Player[]): Encounter[] {
  const names = new Map(players.map(p => [p.id, p.name]))
  const byName = (a: string, b: string) => alphabet.compare(names.get(a) ?? a, names.get(b) ?? b) || compare(a,b)
  const groups = new Map<string, Encounter>()
  for (const match of matches) {
    const {a, b, score} = match
    if (!score || match.skipped || match.cancelled || match.scoreRemoved ||
      score.length !== 2 || !score.every(Number.isInteger) || Math.max(...score) !== 5 ||
      score[0] === score[1] || Math.min(...score) < 0) continue
    if (!a.length || !b.length || a.length > 2 || b.length > 2 || new Set([...a,...b]).size !== a.length+b.length) continue
    const pair = sides(match)
    const key = JSON.stringify(pair)
    let group = groups.get(key)
    if (!group) {
      group = {key, a:pair[0], b:pair[1], goals:[0,0], score:[0,0], played:0}
      groups.set(key,group)
    }
    const left = group.a.includes(a[0]) ? 0 : 1
    group.goals[left] += score[0]
    group.goals[1-left] += score[1]
    group.played++
  }
  for (const group of groups.values()) {
    const [a,b] = group.goals
    if (a === b) {
      const firstA = [...group.a].sort(byName)[0]
      const firstB = [...group.b].sort(byName)[0]
      group.decider = byName(firstA,firstB) < 0 ? firstA : firstB
      group.score = group.decider === firstA ? [5,4] : [4,5]
    } else {
      // Truncate the lower total on a five-goal scale, e.g. 14:10 becomes 5:3.
      const goals = Math.floor(5 * Math.min(a,b) / Math.max(a,b))
      group.score = a > b ? [5,goals] : [goals,5]
    }
  }
  return [...groups.values()].sort((a,b) => compare(a.key,b.key))
}

type Transfer = { winner:number, winner2?:number, loser:number, loser2?:number, rate:number }

function simulate(transfers: Transfer[], rows: RankingRow[], {iterations, start, bonus}: EncounterSettings) {
  // All distinct encounters grant their bonuses before the very first transfer.
  const initial = Float64Array.from(rows, row => start + bonus * row.played)
  const balances = new Float64Array(rows.length)
  const totals = new Float64Array(rows.length)
  const carry = new Float64Array(rows.length)
  // Each shuffle starts from the previous permutation, with the same seed
  // on every device. No order dependence on database rows or render timing.
  let seed = 0x7f4a7c15
  const runs = transfers.length < 2 ? 1 : iterations
  for (let run = 0; run < runs; run++) {
    balances.set(initial)
    for (let i = transfers.length - 1; i > 0; i--) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      const j = Math.floor((seed >>> 0) / 4294967296 * (i + 1))
      const temp = transfers[i]
      transfers[i] = transfers[j]
      transfers[j] = temp
    }
    for (const {winner, winner2, loser, loser2, rate} of transfers) {
      let sum = balances[loser] * rate
      balances[loser] -= sum
      if (loser2 !== undefined) {
        const loss = balances[loser2] * rate
        balances[loser2] -= loss
        sum += loss
      }
      if (winner2 !== undefined) {
        sum /= 2
        balances[winner2] += sum
      }
      balances[winner] += sum
    }
    // Keep the low digits when averaging many runs near a rounding boundary.
    for (let i = 0; i < rows.length; i++) {
      const increment = balances[i] - carry[i]
      const total = totals[i] + increment
      carry[i] = (total - totals[i]) - increment
      totals[i] = total
    }
  }
  return totals.map(total => total / runs)
}

// Use the same decimal rounding as the table, including cases like 1.005.
const rankPoints = new Intl.NumberFormat('en-US',{useGrouping:false,maximumFractionDigits:2})

export function encounterRankings(
  matches: Match[], settings: EncounterSettings, players: Player[], mode: RankingMode = 'all', include: string[] = [],
): RankingRow[] {
  const rows: RankingRow[] = []
  const listed = new Map<string, number>()
  const opponents = new Map<string, number>()
  const size = mode === 'all' ? 0 : mode === 'single' ? 1 : 2
  const transfers: Transfer[] = []

  function register(id: string, pool = listed) {
    const known = pool.get(id)
    if (known !== undefined) return known
    const index = rows.length
    pool.set(id,index)
    rows.push({ id, rating:settings.start, played:0, wins:0, losses:0, goalsFor:0, goalsAgainst:0, rank:0 })
    return index
  }

  function record(team: string[], scored: number, conceded: number) {
    // Keep an opponent's balance for mixed transfers, separate from their
    // own appearances in the role selected by the ranking filter.
    const pool = size && team.length !== size ? opponents : listed
    return team.map(id => {
      const index = register(id,pool)
      const row = rows[index]
      row.played++
      if (scored === 5) row.wins++
      else row.losses++
      row.goalsFor += scored
      row.goalsAgainst += conceded
      return index
    })
  }

  for (const {a,b,score:[left,right]} of aggregateEncounters(matches,players)) {
    if (size && a.length !== size && b.length !== size) continue
    const sideA = record(a,left,right)
    const sideB = record(b,right,left)
    const rates = a.length === 1 && b.length === 1 ? settings.single : settings.double
    const rate = rates[Math.min(left,right)] / 100
    const [winner,winner2] = left === 5 ? sideA : sideB
    const [loser,loser2] = left === 5 ? sideB : sideA
    transfers.push({ winner, winner2, loser, loser2, rate })
  }
  const averages = simulate(transfers,rows,settings)
  for (const id of include) register(id)
  const table = Array.from(listed.values(), index => {
    const row = rows[index]
    if (row.played) row.rating = averages[index]
    // Retain full precision on each row and place unplayed entries last.
    return {row, points:row.played ? Number(rankPoints.format(row.rating)) : -1}
  })
  table.sort((a,b) => b.points - a.points || compare(a.row.id,b.row.id))
  return table.map(({row,points},i) => {
    const previous = table[i-1]
    row.rank = previous?.points === points ? previous.row.rank : i+1
    return row
  })
}
