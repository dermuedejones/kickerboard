import type { Permission } from './permissions.ts'

export type DrawMode = 'auto' | 'single' | 'mixed' | 'double'
export type RankingMode = 'all' | 'single' | 'double'
export type Branding = { title:string, icon:string, revision:number }
export type ScoringMode = 'elo' | 'points' | 'winRate' | 'goalDifference' | 'encounters'
export type Match = {
  id: string
  extra?: true
  a: string[]
  b: string[]
  score: [number, number] | null
  skipped?: boolean
  // Both flags keep a game out of the queue. Only a removed result is
  // directly editable again, a cancellation needs a deliberate late entry.
  cancelled?: true
  scoreRemoved?: true
  playedAt?: number
}
// An extra game belongs to a tournament, never to its bracket or draw.
export type ExtraGame = Match & {
  extra: true
  date: string
  roundId?: string
  after?: string
}
export type ScoreChange = {
  liveRevision?: number
  tournamentId: string
  match: Match
  score: Match['score']
  roundEnded?: boolean
  tournamentFinished?: boolean
  lateEntry?: boolean
}
export type EncounterSettings = {
  iterations: number
  start: number
  bonus: number
  // Percent of each loser's balance for 5:0, 5:1, 5:2, 5:3 and 5:4.
  single: number[]
  double: number[]
}
export type Settings = {
  k: number
  iterations: number
  single: number
  mixed: number
  double: number
  rankingMethod?: 'elo' | 'encounters'
  encounters?: EncounterSettings
}
export type TournamentScoring = {
  mode: ScoringMode
  elo: Settings
  encounters?: EncounterSettings
}
export type RankingRow = {
  id: string
  rating: number
  played: number
  wins: number
  losses: number
  goalsFor: number
  goalsAgainst: number
  rank: number
}
export type Player = {
  id: string
  name: string
  image: string
  nickname?: string
}
export type Session = {
  admin: boolean
  permissions?: Permission[]
  permissionGrants?: {playerId:string,permissions:Permission[]}[]
  canAdmin?: boolean
  adminAccess?: { playerId: string, active: boolean, pending: boolean, pendingUntil?: number }[]
  playerId: string | null
  pending: string | null
  requests: {id:string,playerId:string,note:string}[]
}
export type QueueSettings = {
  king?: boolean
  challenge?: boolean
  mode: 'manual' | 'rolling'
  strategy: 'throughput' | 'balanced'
  format: DrawMode
  window: number
  pause: 'postpone' | 'skip'
  running: boolean
  startedAt: number | null
  roundId?: string
  pausedAt?: number
  pausedMs?: number
  minutes: number
  limit: number
}
export type Round = {
  // Original zero-based draw positions of deleted group games. No result or game remains.
  omittedGroupGames?: number[]
  king?: boolean
  challenge?: boolean
  id: string
  date: string
  ended?: 'admin' | 'time' | 'limit' | 'next' | 'tournament'
  sequential?: boolean
  rolling?: boolean
  format?: DrawMode
  strategy?: QueueSettings['strategy']
  matches: Match[]
}
export type Classic = {
  format: 'single' | 'double' | 'mixed'
  groupCount: number
  qualifiers: number
  // Absent while registration is open. Each group holds fixed sides in draw order.
  groups?: string[][][]
}
export type Tournament = {
  extraGames?: ExtraGame[]
  playerExtraGames?: boolean
  resumeAfter?: string
  invitation?: {id:string, from:string, to:string}
  id: string
  name: string
  date: string
  kind: 'day' | 'league'
  finished: boolean
  players: string[]
  rounds: Round[]
  description?: string
  image?: string
  registration?: boolean
  paused?: string[]
  queue?: QueueSettings
  classic?: Classic
  scoring?: TournamentScoring
}
export type TournamentStats = {
  id: string
  participants: number
  games: number
  goals: number
  photos: number
  entries: number
  reactions: number
}
export type State = {
  version: number
  players: Player[]
  tournaments: Tournament[]
  settings: Settings
}
