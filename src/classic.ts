import type { Tournament } from './types.ts'

type Fixture = { a: string[], b: string[] }
type Slot = string[] | null
type PlayoffRound = { name: string, slots: Slot[][] }

// Rotate an odd number of entrants around a circle. In each cycle the centre
// plays the fixed entrant (even group) or rests (odd group).
function roundRobin(group: string[][]) {
  const size = group.length
  const ring = size % 2 ? size : size - 1
  const cycles: Fixture[][] = []
  for (let turn = 0; turn < ring; turn++) {
    const fixtures: Fixture[] = []
    // Five entrants need alternating pair order and a different rotation to
    // avoid consecutive appearances at the boundary between two cycles.
    const centre = size === 5 ? [0, 1, 3, 2, 4][turn] : turn
    if (size > ring) {
      const fixed = group[ring], other = group[centre]
      fixtures.push(turn % 2 ? { a: fixed, b: other } : { a: other, b: fixed })
    }
    for (let offset = 1; offset <= (ring - 1) / 2; offset++) {
      fixtures.push({ a: group[(centre + offset) % ring], b: group[(centre + ring - offset) % ring] })
    }
    if (size === 5 && turn % 2 === 0) fixtures.reverse()
    cycles.push(fixtures)
  }
  return cycles
}

export function groupFixtures(groups: string[][][]): Fixture[] {
  const plans = groups.map(roundRobin)
  const fixtures: Fixture[] = []
  const turns = Math.max(0, ...plans.map(plan => plan.length))
  for (let turn = 0; turn < turns; turn++) {
    const width = Math.max(...plans.map(plan => plan[turn]?.length ?? 0))
    for (let i = 0; i < width; i++) {
      for (const plan of plans) {
        const fixture = plan[turn]?.[i]
        if (fixture) fixtures.push(fixture)
      }
    }
  }
  return fixtures
}

export function groupTable(t: Tournament, index: number) {
  const rows = (t.classic?.groups?.[index] ?? []).map(ids => ({
    ids, played: 0, wins: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, points: 0,
  }))
  const sides = new Map(rows.flatMap(row => row.ids.map(id => [id, row] as const)))
  for (const match of t.rounds[0]?.matches ?? []) {
    if (!match.score) continue
    const a = sides.get(match.a[0]), b = sides.get(match.b[0])
    if (!a || !b) continue
    const [left, right] = match.score
    a.played++
    b.played++
    a.goalsFor += left
    a.goalsAgainst += right
    b.goalsFor += right
    b.goalsAgainst += left
    const [winner, loser] = left > right ? [a, b] : [b, a]
    winner.wins++
    winner.points += 3
    loser.losses++
  }
  // Stable sorting leaves exact ties in the original group draw order.
  return rows.sort((a, b) => b.points - a.points
    || (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst)
    || b.goalsFor - a.goalsFor)
}

const stages = ['Finale', 'Halbfinale', 'Viertelfinale', 'Achtelfinale', 'Sechzehntelfinale', 'Runde der letzten 64']

export function stageName(t: Tournament, roundIndex: number): string {
  if (!t.classic) return 'Runde ' + (roundIndex + 1)
  if (roundIndex === 0) return 'Gruppenphase'
  const depth = Math.ceil(Math.log2(t.classic.groupCount * t.classic.qualifiers))
  return stages[depth - roundIndex] ?? 'Runde ' + (roundIndex + 1)
}

// Adjacent bracket slots can meet immediately, slots in different halves can
// meet only in the final. Compare the smallest bracket section they share.
function separation(position: number, group: number[], rank: number) {
  for (let span = 2; span <= 64; span *= 2) {
    if (group.some((p, i) => i !== rank && Math.floor(p / span) === Math.floor(position / span))) return span
  }
  return Infinity
}

function seedBracket(t: Tournament): Slot[] {
  const groups = t.classic?.groups
  const matches = t.rounds[0]?.matches
  if (!groups || !matches || matches.some(m => !m.score)) return []
  const expected = groups.reduce((sum, group) => sum + group.length * (group.length - 1) / 2, 0)
  if (matches.length + (t.rounds[0].omittedGroupGames?.length ?? 0) !== expected) return []
  const qualifiers = t.classic!.qualifiers
  const field = groups.length * qualifiers
  const tables = groups.map((_, i) => groupTable(t, i))
  if (field < 2 || tables.some(table => table.length < qualifiers)) return []

  // Mirror the seeds for each level: 1–8, 4–5, 2–7, 3–6 for an eight-slot draw.
  // Rank all group winners first, then runners-up, etc. Ties use group order.
  let seeds = [1, 2]
  while (seeds.length < field) {
    const sum = seeds.length * 2 + 1
    seeds = seeds.flatMap(seed => [seed, sum - seed])
  }
  const byes = seeds.length - field
  const slots = Array<Slot>(seeds.length).fill(null)
  const positions = groups.map((_, i) =>
    Array.from({ length: qualifiers }, (_, rank) => seeds.indexOf(rank * groups.length + i + 1)))
  // Keep the group winners in place and the byes with the highest seeds.
  // Exchange equally placed entrants only if it delays their earliest rematch.
  for (let rank = qualifiers - 1; rank > 0; rank--) {
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const left = positions[i][rank], right = positions[j][rank]
        if ((seeds[left] <= byes) !== (seeds[right] <= byes)) continue
        const current = Math.min(separation(left, positions[i], rank), separation(right, positions[j], rank))
        const swapped = Math.min(separation(right, positions[i], rank), separation(left, positions[j], rank))
        if (swapped > current) {
          positions[i][rank] = right
          positions[j][rank] = left
        }
      }
    }
  }
  positions.forEach((group, i) => group.forEach((position, rank) => {
    slots[position] = tables[i][rank].ids
  }))
  return slots
}

function bracket(t: Tournament) {
  const rounds: PlayoffRound[] = []
  let sides = seedBracket(t)
  for (let stage = 1; sides.length > 1; stage++) {
    const slots: Slot[][] = []
    const winners: Slot[] = []
    let game = 0
    for (let i = 0; i < sides.length; i += 2) {
      const a = sides[i], b = sides[i + 1]
      slots.push([a, b])
      // Only a first-stage empty slot is a bye. It consumes no stored match.
      if (stage === 1 && !b) winners.push(a)
      else {
        const score = t.rounds[stage]?.matches[game++]?.score
        winners.push(score ? score[0] > score[1] ? a : b : null)
      }
    }
    rounds.push({ name: stageName(t, stage), slots })
    sides = winners
  }
  return { rounds, winner: sides[0] ?? undefined }
}

export function playoffRounds(t: Tournament): PlayoffRound[] {
  return bracket(t).rounds
}

export function nextFixtures(t: Tournament): Fixture[] {
  if (!t.classic?.groups) return []
  if (!t.rounds.length) return groupFixtures(t.classic.groups)
  if (t.rounds.at(-1)!.matches.some(m => !m.score)) return []
  const next = playoffRounds(t)[t.rounds.length - 1]
  if (!next || (t.rounds.length > 1 && next.slots.some(([a, b]) => !a || !b))) return []
  return next.slots.flatMap(([a, b]) => a && b ? [{ a, b }] : [])
}

export function classicWinner(t: Tournament): string[] | undefined {
  return bracket(t).winner
}
