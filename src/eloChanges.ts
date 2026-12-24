import { rankings } from './elo.ts'
import type { Match, RankingRow, Settings } from './types.ts'

export type Change = { from:number, to:number }
export type RatingView = {
  scope:string
  matches:Match[]
  settings:Settings
  rows?:RankingRow[]
  tournamentMatches?:Match[]
}

// Compare two snapshots of the same view. A correction, removal, import or
// filter change must not be announced as a newly completed game.
export function completedRatings(before:RatingView, after:RatingView) {
  if (before.scope !== after.scope) return null
  const old = new Map(before.matches.map(m=>[m.id,m]))
  const finished:Match[] = []
  let previousCount = 0
  for (const match of after.matches) {
    if (!match.score) continue
    const prior = old.get(match.id)
    if (!prior || prior.a.join('/')!==match.a.join('/') || prior.b.join('/')!==match.b.join('/')) return null
    if (prior.score) {
      if (prior.score[0]!==match.score[0] || prior.score[1]!==match.score[1]) return null
      previousCount++
    } else if (prior.skipped) return null
    else finished.push(match)
  }
  if (before.matches.filter(m=>m.score).length!==previousCount) return null
  if (!finished.length) return undefined
  const visible = after.tournamentMatches
  const matches = visible ? finished.filter(m=>visible.includes(m)) : finished
  if (!matches.length) return null
  // Use the rounded values from the actual shuffled Elo calculation. Adding
  // a fixed K-factor bonus would disagree with the table after several games.
  const table = (view:RatingView) => new Map((view.rows ?? rankings(view.matches,view.settings)).map(row=>[row.id,row.rating]))
  const from = table(before)
  const to = table(after)
  const changes = new Map<string,Change>()
  for (const match of matches) for (const id of [...match.a,...match.b]) {
    const rating = to.get(id)
    if (rating !== undefined) changes.set(id,{from:from.get(id) ?? 1000,to:rating})
  }
  return {matches,changes}
}
