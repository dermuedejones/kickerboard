import { gameRounds } from './schedule.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Tournament, TournamentStats } from './types.ts'

export function createTournamentStats(db: DatabaseSync) {
  // The covering index keeps the JPEGs out of the scan. Count each table
  // separately so a reaction never multiplies the number of gallery items.
  db.exec('CREATE INDEX IF NOT EXISTS gallery_kind ON gallery(tournamentId, kind)')
  const counts = db.prepare(`
    WITH selected AS (SELECT value AS id FROM json_each(?))
    SELECT tournamentId, COUNT(*) FILTER (WHERE kind = 'photo') AS photos,
      COUNT(*) FILTER (WHERE kind = 'entry') AS entries, 0 AS reactions
    FROM gallery WHERE tournamentId IN (SELECT id FROM selected) GROUP BY tournamentId
    UNION ALL
    SELECT tournamentId, 0, 0, COUNT(*)
    FROM reactions WHERE tournamentId IN (SELECT id FROM selected) GROUP BY tournamentId
  `)
  return (tournaments: Tournament[]): TournamentStats[] => {
    const items = new Map<string, TournamentStats>()
    for (const t of tournaments) {
      let games = 0, goals = 0
      for (const round of gameRounds(t)) {
        for (const { score } of round.matches) {
          if (!score) continue
          games++
          goals += score[0] + score[1]
        }
      }
      items.set(t.id, { id: t.id, participants: t.players.length, games, goals, photos: 0, entries: 0, reactions: 0 })
    }
    for (const row of counts.all(JSON.stringify([...items.keys()]))) {
      const item = items.get(String(row.tournamentId))!
      item.photos += Number(row.photos)
      item.entries += Number(row.entries)
      item.reactions += Number(row.reactions)
    }
    return [...items.values()]
  }
}
