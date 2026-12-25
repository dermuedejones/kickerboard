import { rankings } from './elo.ts'
import type { playerStats } from './playerStats.ts'

export type Timeline = NonNullable<ReturnType<typeof playerStats>['timeline']>
export type Point = {played:number, rating:number}

// Sample positions in the player's history, never individual matches inside a
// calculation. Every point uses the complete prefix and configured iterations.
// Large histories use fewer points, with at most eleven extra table calculations.
export function eloHistory({matches,settings,mode,id,checkpoints,current}:Timeline) {
  const total = checkpoints.length
  const budget = Math.floor(2_000_000 / (matches.length * settings.iterations))
  const steps = Math.min(total,12,Math.max(3,budget))
  const points:Point[] = [{played:0,rating:1000}]
  for (let i=1;i<steps;i++) {
    const played = Math.round(total*i/steps)
    const prefix = matches.slice(0,checkpoints[played-1])
    const rating = rankings(prefix,settings,mode,[id]).find(r=>r.id===id)!.rating
    points.push({played,rating})
  }
  // Opponents may have played again since this person's latest result.
  // Always end on the current table value, with those games included.
  if (total) points.push({played:total,rating:current})
  return points
}
