import { Trash2 } from 'lucide-react'
import { useLiveMatch } from './goalFeed'
import { canDeleteGame, displayName } from './policy'
import { scoreLocation } from './gameLocation'
import { Actions, Dialog, Person, useApp } from './ui'
import type { Match, Tournament } from './types'
import './deleteGame.css'

type GameProps = {t:Tournament,match:Match}

function DeleteGameDialog({t,match,version}:GameProps & {version:number}) {
  const {action,busy} = useApp()
  const note = !match.extra && t.classic
    ? 'Das Gruppenspiel entfällt ohne Punkte oder Tore.'
    : !match.extra && t.queue?.running
      ? 'Die Automatik füllt freie Plätze in der Warteschlange wieder auf.'
      : 'Alle anderen Spiele bleiben erhalten.'
  const side = (ids:string[]) => <div>{ids.map(id=><Person key={id} id={id} size={28}/>)}</div>
  return <Dialog title="Spiel löschen?" hint={t.name+' · '+scoreLocation(t,match).label}>
    <div className="delete-pair">{side(match.a)}<span>gegen</span>{side(match.b)}</div>
    <p className="hint">Diese Partie wird für alle dauerhaft gelöscht. {note}</p>
    <Actions><button type="button" className="btn danger" disabled={busy}
      onClick={()=>action('game/delete',{tournamentId:t.id,matchId:match.id,version},'Spiel gelöscht')}>
      <Trash2 size={16}/>Spiel löschen
    </button></Actions>
  </Dialog>
}

export function DeleteGameButton({t,match,className=''}:GameProps & {className?:string}) {
  const {busy,data,players,session,show} = useApp()
  const live = useLiveMatch(match)
  if (live || !canDeleteGame(t,match,session)) return null
  const team = (ids:string[]) => ids.map(id=>displayName(players.get(id)!)).join(' & ')
  const pairing = team(match.a)+' gegen '+team(match.b)
  return <button type="button" className={'delete-game '+className} title="Spiel löschen"
    aria-label={'Spiel löschen · '+pairing} aria-haspopup="dialog" disabled={busy}
    onClick={e=>{e.stopPropagation(); show(<DeleteGameDialog t={t} match={match} version={data.version}/>)}}><Trash2 size={16}/></button>
}
