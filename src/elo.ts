import type { Match, RankingMode, RankingRow, Settings } from './types.ts'

type Game = { a: number[], b: number[], outcome: number, k: number }
const initialRating = 1000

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
): RankingRow[] {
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
    const weight = a.length !== b.length ? settings.mixed : a.length === 1 ? settings.single : settings.double
    games.push({
      a: record(a, left, right),
      b: record(b, right, left),
      outcome: left === 5 ? 1 : 0,
      k: settings.k * weight / 100,
    })
  }

  for (const id of include) register(id)
  const ratings = simulate(games, rows.length, settings.iterations)
  const table = Array.from(players.values(), index => ({ ...rows[index], rating: ratings[index] }))
  table.sort((a, b) =>
    Number(b.played > 0) - Number(a.played > 0) ||
    b.rating - a.rating ||
    (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst) ||
    b.wins - a.wins,
  )
  table.forEach((row, i) => {
    const previous = table[i - 1]
    const tied = previous && previous.rating === row.rating && Boolean(previous.played) === Boolean(row.played)
    row.rank = tied ? previous.rank : i + 1
  })
  return table
}
