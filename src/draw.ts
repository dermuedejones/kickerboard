import type { DrawMode, Match } from './types.ts'

type Entrant = {
  id: string
  games: number
  last: number
  lastTeam?: string[]
  formats: number[]
  solo: number
  partners: Map<string, number>
  opponents: Map<string, number>
}

function shuffle<T>(list: T[], random: () => number) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const temp = list[i]
    list[i] = list[j]
    list[j] = temp
  }
}

// Aim for half the appearances in doubles, a quarter each in singles and 1v2.
// Choose the most underrepresented format that won't leave someone alone.
function groupSizes(n: number, mode: DrawMode, totals: number[], preferDoubles: boolean) {
  if (mode !== 'auto') {
    const size = { single: 2, mixed: 3, double: 4 }[mode]
    return Array<number>(Math.floor(n / size)).fill(size)
  }
  const total = totals[2] + totals[3] + totals[4] + n
  const deficit = (size: number) => total * (size === 4 ? 0.5 : 0.25) - totals[size] - size / 2
  const sizes: number[] = []
  while (n >= 2) {
    const options = [4, 3, 2].filter(size => size <= n && n - size !== 1)
    const best = preferDoubles ? options[0] : options.reduce((a, b) => deficit(b) > deficit(a) ? b : a)
    sizes.push(best)
    totals[best] += best
    n -= best
  }
  return sizes
}

// In a group of three, the first person is the solo player. In doubles,
// seats 0 and 1 form the first pair. Penalize repeated partners most.
function cost(group: Entrant[]) {
  const size = group.length
  const split = size === 4 ? 2 : 1
  let score = size === 3 ? 3 * group[0].solo : 0
  for (let i = 0; i < size; i++) {
    const a = group[i]
    score += a.formats[size]
    for (let j = i + 1; j < size; j++) {
      const b = group[j]
      const partners = (i < split) === (j < split)
      score += partners ? 6 * (a.partners.get(b.id) ?? 0) : 3 * (a.opponents.get(b.id) ?? 0)
      if (a.last >= 0 && a.last === b.last && partners === (a.lastTeam === b.lastTeam)) score += 2
    }
  }
  return score
}

function improve(groups: Entrant[][]) {
  const seats = groups.flatMap(group => group.map((_, index) => ({ group, index })))
  // Only the two affected matches need re-evaluating for each swap.
  for (let p = 0; p < seats.length; p++) {
    const { group: a, index: i } = seats[p]
    for (let q = p + 1; q < seats.length; q++) {
      const { group: b, index: j } = seats[q]
      const before = cost(a) + cost(b)
      const first = a[i]
      a[i] = b[j]
      b[j] = first
      if (cost(a) + cost(b) >= before) {
        b[j] = a[i]
        a[i] = first
      }
    }
  }
  return groups.reduce((sum, group) => sum + cost(group), 0)
}

export function drawRound(
  playerIds: string[], history: Match[], mode: DrawMode = 'auto', random = Math.random,
  preferDoubles = false,
): Match[] {
  const roster = new Map<string, Entrant>()
  for (const id of playerIds) {
    roster.set(id, {
      id, games: 0, last: -1, formats: [0, 0, 0, 0, 0], solo: 0,
      partners: new Map(), opponents: new Map(),
    })
  }
  const totals = [0, 0, 0, 0, 0]
  history.forEach(({ a, b }, index) => {
    const size = a.length + b.length
    totals[size] += size
    for (const team of [a, b]) {
      for (const id of team) {
        const player = roster.get(id)
        if (!player) continue
        player.games++
        player.last = index
        player.lastTeam = team
        player.formats[size]++
        if (size === 3 && team.length === 1) player.solo++
        for (const mate of team) {
          if (mate !== id) player.partners.set(mate, (player.partners.get(mate) ?? 0) + 1)
        }
        for (const rival of team === a ? b : a) {
          player.opponents.set(rival, (player.opponents.get(rival) ?? 0) + 1)
        }
      }
    }
  })

  const sizes = groupSizes(roster.size, mode, totals, preferDoubles)
  if (!sizes.length) return []
  const players = [...roster.values()]
  shuffle(players, random)
  // Assign byes before optimizing matchups so variety never costs anyone a game.
  players.sort((a, b) => a.games - b.games || a.last - b.last)
  players.length = sizes.reduce((sum, size) => sum + size, 0)

  let best: Entrant[][] = []
  let bestCost = Infinity
  const attempts = Math.min(8, Math.ceil(128 / players.length))
  for (let attempt = 0; attempt < attempts && bestCost > 0; attempt++) {
    shuffle(players, random)
    let start = 0
    const groups = sizes.map(size => {
      const group = players.slice(start, start + size)
      start += size
      return group
    })
    const value = history.length ? improve(groups) : 0
    if (value < bestCost) {
      bestCost = value
      best = groups
    }
  }
  return best.map(group => {
    const ids = group.map(person => person.id)
    const split = ids.length === 4 ? 2 : 1
    const id = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    return { id, a: ids.slice(0, split), b: ids.slice(split), score: null }
  })
}

export function validateRound(matches: Match[], playerIds: string[], sequential = false): string | null {
  if (!Array.isArray(matches) || !matches.length) return 'Bitte füge mindestens eine Partie hinzu.'
  const eligible = new Set(playerIds)
  const used = new Set<string>()
  for (const match of matches) {
    if (sequential) used.clear()
    for (const side of [match?.a, match?.b]) {
      if (!Array.isArray(side) || side.length < 1 || side.length > 2) {
        return 'Wähle für jede Seite einen oder zwei Spieler aus.'
      }
      for (const id of side) {
        if (!eligible.has(id)) return 'Wähle nur Spieler aus diesem Turnier aus.'
        if (used.has(id)) return sequential
          ? 'Jeder Spieler darf pro Partie nur einmal antreten.'
          : 'Jeder Spieler darf pro Runde nur einmal antreten.'
        used.add(id)
      }
    }
  }
  return null
}
