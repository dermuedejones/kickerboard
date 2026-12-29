import type { Tournament, Player, Session, Match } from './types.ts'
import { demoId } from './seed.ts'
import { canAssist } from './permissions.ts'
export const isOpen = (t:Tournament) => !t.finished && !t.classic?.groups && (t.registration ?? t.id === demoId)
export function canInsertGame(t:Tournament, session:Session) {
  return !t.finished && (canAssist(session,t,'insertGames') ||
    (t.playerExtraGames === true && !!session.playerId && t.players.includes(session.playerId)))
}
export function canDeleteGame(t:Tournament, match:Match, session:Session) {
  if (t.finished || match.score || match.skipped) return false
  if (!session.admin && (!session.playerId || !t.players.includes(session.playerId))) return false
  // Once the first knockout stage starts, all group games are settled.
  // Extra games are always independent of the bracket.
  return !t.classic || t.rounds.length<=1 || !!match.extra
}
export const displayName = (p:Player) => p.nickname?.trim() || p.name
export const normalized = (name:string) => name.trim().normalize('NFKC').toLocaleLowerCase('de')
export function nameTaken(players:Player[], p:Player) {
  const claimed = [normalized(p.name), normalized(p.nickname || '')].filter(Boolean)
  return players.some(other => p.id !== other.id && (claimed.includes(normalized(other.name)) || claimed.includes(normalized(other.nickname || ''))))
}
