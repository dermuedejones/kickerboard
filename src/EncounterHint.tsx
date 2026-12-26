import type { ReactNode } from 'react'
import { outstanding } from './schedule'
import type { Match } from './types'
import { useEncounter } from './useEncounters'
import './encounterHint.css'

// Keep the previous meetings separate from both the live score and the result.
// The welcome screen, bracket and live counter may present the teams in reverse.
export function EncounterHint({match, flip=false, tournamentId}:{match:Match, flip?:boolean, tournamentId?:string}) {
  const encounter = useEncounter(match, tournamentId)
  if (!outstanding(match) || !match.a.every(Boolean) || !match.b.every(Boolean)) return null
  const format = ([a,b]:[number,number]) => flip ? b+':'+a : a+':'+b
  const title = encounter
    ? 'Turnierübergreifender Begegnungsstand aus ' + encounter.played + (encounter.played===1?' Spiel':' Spielen') + ' · Tore ' + format(encounter.goals)
    : 'Für diese Begegnung gibt es noch kein Ergebnis.'
  return <span className="encounter-hint" title={title}>
    {encounter ? 'Bilanz '+format(encounter.score) : 'Erstduell'}
  </span>
}

export function EncounterStack({match,children}:{match:Match,children:ReactNode}) {
  if (!outstanding(match)) return children
  return <span className="encounter-stack">{children}<EncounterHint match={match}/></span>
}
