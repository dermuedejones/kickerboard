import { encounterDefaults, encounterRankings } from './encounters.ts'
import type { Match, Player, RankingMode, RankingRow, ScoringMode, Settings, Tournament } from './types.ts'

type Game = { a: number[], b: number[], outcome: number, k: number }
const initialRating = 1000
const methods = {
  elo: { label: 'Elo', name: 'Elo' },
  points: { label: 'Pkt.', name: 'Klassische Punkte' },
  winRate: { label: 'Quote', name: 'Siegquote' },
  goalDifference: { label: 'Diff.', name: 'Tordifferenz' },
  encounters: { label: 'Pkt.', name: 'Begegnungspunkte' },
} as const

// A legacy tournament stays on Elo even if the global method later changes.
export function scoringFor(settings: Settings, tournament?: Tournament) {
  const local = tournament?.scoring
  const method = tournament ? local?.mode ?? 'elo' : settings.rankingMethod ?? 'elo'
  const encounters = (tournament ? local?.encounters : settings.encounters) ?? encounterDefaults
  return {method, settings:local?.elo ?? settings, encounters}
}

export function scoringLabel(method: ScoringMode) {
  return methods[method].label
}

export function scoringName(method: ScoringMode) {
  return methods[method].name
}

function difference(row: RankingRow) {
  return row.goalsFor - row.goalsAgainst
}

export function scoringValue(row: RankingRow, method: ScoringMode): number {
  switch (method) {
    case 'encounters':
    case 'elo': return row.rating
    case 'points': return 3 * row.wins
    case 'winRate': return row.played ? Math.round(row.wins * 1000 / row.played) / 10 : 0
    case 'goalDifference': return difference(row)
  }
}

export function scoringText(row: RankingRow, method: ScoringMode): string {
  if (method === 'encounters') return row.rating.toLocaleString('de-DE',{maximumFractionDigits:2})
  if (!row.played && method !== 'elo') return '–'
  const value = scoringValue(row, method)
  if (method === 'winRate') return value.toLocaleString('de-DE') + ' %'
  if (method === 'goalDifference' && value > 0) return '+' + value
  return String(value)
}

function compareRank(a: RankingRow, b: RankingRow, method: ScoringMode) {
  if (Boolean(a.played) !== Boolean(b.played)) return a.played ? -1 : 1
  const wins = b.wins - a.wins
  const diff = difference(b) - difference(a)
  switch (method) {
    case 'encounters':
    case 'elo': return b.rating - a.rating
    case 'points': return wins || diff || b.goalsFor - a.goalsFor
    // Compare the exact fractions before rounding for display.
    case 'winRate': return b.wins * a.played - a.wins * b.played || wins || diff
    case 'goalDifference': return diff || wins || b.goalsFor - a.goalsFor
  }
}

// A local, reproducible shuffle keeps the same results stable on every device.
function simulate(games: Game[], size: number, iterations: number) {
  let seed = 0x7f4a7c15
  function random() {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  }

  const ratings = new Float64Array(size)
  const totals = new Float64Array(size)
  const runs = games.length < 2 ? 1 : Math.max(1, Math.trunc(iterations))
  for (let run = 0; run < runs; run++) {
    ratings.fill(initialRating)
    // Pair each Fisher-Yates shuffle with its reverse to reduce order bias.
    const reverse = run % 2 === 1
    if (!reverse) {
      for (let i = games.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        const temp = games[i]
        games[i] = games[j]
        games[j] = temp
      }
    }

    for (let i = 0; i < games.length; i++) {
      const { a, b, outcome, k } = games[reverse ? games.length - i - 1 : i]
      const left = a.length === 1 ? ratings[a[0]] : (ratings[a[0]] + ratings[a[1]]) / 2
      const right = b.length === 1 ? ratings[b[0]] : (ratings[b[0]] + ratings[b[1]]) / 2
      const expected = 1 / (1 + 10 ** ((right - left) / 400))
      const change = k * (outcome - expected)
      for (const index of a) ratings[index] += change
      for (const index of b) ratings[index] -= change
    }
    for (let i = 0; i < size; i++) totals[i] += ratings[i]
  }
  return totals.map(total => Math.round(total / runs))
}

export function rankings(
  matches: Match[],
  settings: Settings,
  mode: RankingMode = 'all',
  include: string[] = [],
  method: ScoringMode = 'elo',
  roster: Player[] = [],
  encounters = settings.encounters ?? encounterDefaults,
): RankingRow[] {
  if (method === 'encounters') return encounterRankings(matches,encounters,roster,mode,include)
  const rows: RankingRow[] = []
  const players = new Map<string, number>()
  // Against a mixed team the other role has its own Elo for predictions.
  // Its games never enter the same person's stats or rating in the listed role.
  const opponents = new Map<string, number>()
  const teamSize = mode === 'all' ? 0 : mode === 'single' ? 1 : 2

  function register(id: string, pool = players) {
    const known = pool.get(id)
    if (known !== undefined) return known
    const index = rows.length
    pool.set(id, index)
    rows.push({ id, rating: initialRating, played: 0, wins: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, rank: 0 })
    return index
  }

  function record(team: string[], scored: number, conceded: number) {
    const pool = teamSize && team.length !== teamSize ? opponents : players
    if (method !== 'elo' && pool === opponents) return []
    return team.map(id => {
      const index = register(id, pool)
      const row = rows[index]
      row.played++
      if (scored === 5) row.wins++
      else row.losses++
      row.goalsFor += scored
      row.goalsAgainst += conceded
      return index
    })
  }

  const games: Game[] = []
  const ordered = [...matches].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  for (const { a, b, score } of ordered) {
    if (!score || (teamSize && a.length !== teamSize && b.length !== teamSize)) continue
    const [left, right] = score
    if (!score.every(Number.isInteger) || Math.max(left, right) !== 5 || left === right || Math.min(left, right) < 0) continue
    const sideA = record(a, left, right)
    const sideB = record(b, right, left)
    if (method === 'elo') {
      const weight = a.length !== b.length ? settings.mixed : a.length === 1 ? settings.single : settings.double
      games.push({ a: sideA, b: sideB, outcome: left === 5 ? 1 : 0, k: settings.k * weight / 100 })
    }
  }

  for (const id of include) register(id)
  const ratings = method === 'elo' ? simulate(games, rows.length, settings.iterations) : null
  const table = Array.from(players.values(), index => {
    if (ratings) rows[index].rating = ratings[index]
    return rows[index]
  })
  // Goal difference and wins order tied Elo rows without splitting their rank.
  table.sort((a, b) => compareRank(a, b, method) ||
    (method === 'elo' ? difference(b) - difference(a) || b.wins - a.wins : 0))
  table.forEach((row, i) => {
    const previous = table[i - 1]
    const tied = previous && compareRank(previous, row, method) === 0
    row.rank = tied ? previous.rank : i + 1
  })
  return table
}
