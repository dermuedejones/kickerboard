import type { Round } from './types.ts'

export type LegacyRange = [number, number]

// Old single-game records do not distinguish a manual draw from a queue.
// Find possible selections only. Score timestamps cannot identify queue boundaries.
export function legacyBlocks(rounds: Round[]): LegacyRange[] {
  const blocks: LegacyRange[] = []
  let start = -1
  for (const [i, round] of rounds.entries()) {
    if (round.ended || round.matches.length !== 1 || round.rolling !== undefined || round.sequential !== undefined ||
        round.format !== undefined || round.strategy !== undefined) {
      start = -1
      continue
    }
    if (start < 0 || round.date !== rounds[start].date) start = i
    else if (i === start + 1) blocks.push([start, i])
    else blocks[blocks.length - 1][1] = i
  }
  return blocks
}

export function validLegacyRange(blocks: LegacyRange[], [first, last]: LegacyRange) {
  return Number.isInteger(first) && Number.isInteger(last) && first < last &&
    blocks.some(([start, end]) => first >= start && last <= end)
}

export function mergeLegacyRounds(rounds: Round[], range: LegacyRange | null): Round[] {
  if (!range || !validLegacyRange(legacyBlocks(rounds), range)) return rounds
  const [first, last] = range
  const merged: Round = {
    ...rounds[first], rolling: true, sequential: true,
    matches: rounds.slice(first, last + 1).map(round => round.matches[0]),
  }
  return [...rounds.slice(0, first), merged, ...rounds.slice(last + 1)]
}
