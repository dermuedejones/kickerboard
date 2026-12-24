import type { State, Round, Settings, Player, Tournament } from './types.ts'

export const defaults: Settings = { k: 32, iterations: 1000, single: 100, mixed: 100, double: 100 }
export const demoId = 'demo-cup'
// Sample results belong only to the sample tournament, even after the last
// real tournament is deleted. Real matches with a sample player still count.
export const realTournaments = (list: Tournament[]) => list.filter(t => t.id !== demoId)

export function today() {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 10)
}

export function seed(): State {
  const date = today()
  const players: Player[] = [
    'Jonas Weber', 'Lena Hoffmann', 'Max Berger', 'Mia Becker', 'Tim Schneider',
    'Sarah Klein', 'Felix Wagner', 'Anna Fischer', 'David Roth',
  ].map(name => {
    const key = name.split(' ')[0].toLowerCase()
    return { name, id: 'demo-' + key, image: '/images/' + key + '.jpg' }
  })
  const ids = players.map(p => p.id)
  function round(n: number, games: [number[], number[], [number, number] | null][]): Round {
    return {
      id: 'demo-round-' + n, date,
      matches: games.map(([a, b, score], i) => ({
        id: 'demo-game-' + n + '-' + i, a: a.map(i => ids[i]), b: b.map(i => ids[i]), score
      }))
    }
  }
  return {
    version: 1, settings: { ...defaults }, players,
    tournaments: [{
      id: demoId, name: 'Feierabend-Cup', kind: 'day', finished: false, date, players: ids,
      rounds: [
        round(1, [[[0,1],[7,4],[5,1]], [[2],[8,6],[4,5]], [[3],[5],[2,5]]]),
        round(2, [[[4],[2,5],[2,5]], [[7],[6],[5,3]], [[0,3],[8,1],[5,4]]]),
        round(3, [[[3,6],[2,1],[1,5]], [[7,8],[0],[2,5]], [[4],[5],[5,3]]]),
        round(4, [[[0],[2],[5,3]], [[4,3],[1,6],[2,5]], [[5],[7,8],null]]),
      ]
    }]
  }
}
