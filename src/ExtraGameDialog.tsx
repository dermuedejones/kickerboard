import { useState } from 'react'
import { ArrowDownUp, UserRound } from 'lucide-react'
import { EncounterHint } from './EncounterHint'
import { useLiveMatch } from './goalFeed'
import { canInsertGame, displayName } from './policy'
import { queued } from './schedule'
import { Actions, Avatar, Dialog, Select, useApp } from './ui'
import type { Tournament } from './types'
import './extraGame.css'

const formats = [
  {label:'Einzel gegen Einzel', left:1, right:1},
  {label:'Einzel gegen Doppel', left:1, right:2},
  {label:'Doppel gegen Doppel', left:2, right:2},
]

export function ExtraGameDialog({t}:{t:Tournament}) {
  const {action,busy,data,players,session} = useApp()
  const cup = data.tournaments.find(c=>c.id===t.id)
  const live = useLiveMatch(cup && queued(cup)[0])
  const [sides,setSides] = useState({a:[''], b:['']})
  if (!cup || !canInsertGame(cup,session)) return <Dialog title="Spiel einschieben">
    <p className="hint">Der Spielplan kann nicht mehr geändert werden.</p>
    <Actions label="Schließen">{null}</Actions>
  </Dialog>

  const active = cup.players.filter(id=>!cup.paused?.includes(id))
  const names = active.map(id=>players.get(id)!).sort((p,q)=>displayName(p).localeCompare(displayName(q),'de'))
  // Keep the draft across updates, but never submit a player who left or paused.
  const available = new Set(active)
  const current = (id:string) => available.has(id) ? id : ''
  const a = sides.a.map(current), b = sides.b.map(current)
  const selected = [...a,...b]
  const complete = selected.every(Boolean) && new Set(selected).size===selected.length
  const resize = (ids:string[],n:number) => n===1 ? [ids[0]] : [ids[0],ids[1] || '']
  function team(key:'a'|'b', ids:string[]) {
    const label = 'Team '+key.toUpperCase()
    return <div className="extra-team" role="group" aria-label={label}>
      <strong>{label}<small>{ids.length===1 ? 'Einzel' : 'Doppel'}</small></strong>
      <div>{ids.map((id,i)=><div className="extra-seat" key={i}>
        {id ? <Avatar player={players.get(id)!} size={30}/> : <span aria-hidden><UserRound size={17}/></span>}
        <Select disabled={busy} value={id} label={label+', Spieler '+(i+1)}
          onChange={value=>setSides({a,b,[key]:ids.with(i,value)})}>
          <option value="">{i ? 'Partner wählen' : 'Spieler wählen'}</option>
          {names.map(p=><option key={p.id} value={p.id} disabled={p.id!==id && selected.includes(p.id)}>
            {displayName(p)}{p.nickname && p.nickname!==p.name ? ' · '+p.name : ''}
          </option>)}
        </Select>
      </div>)}</div>
    </div>
  }

  return <Dialog title="Spiel einschieben" hint={cup.name}>
    <form className="extra-game" onSubmit={event=>{
      event.preventDefault()
      if (complete && !busy) void action('extra-game',{tournamentId:cup.id,version:data.version,a,b},'Spiel eingeplant')
    }}>
      <div className="segmented extra-formats" role="group" aria-label="Spielform">
        {formats.map(({label,left,right})=>
          <button type="button" key={label} aria-label={label} aria-pressed={selected.length===left+right}
            disabled={busy || active.length<left+right}
            onClick={()=>{ if (selected.length!==left+right) setSides({a:resize(a,left),b:resize(b,right)}) }}>
            {left!==right && a.length>b.length ? '2 gegen 1' : left+' gegen '+right}
          </button>)}
      </div>
      {active.length<4 && <p className="hint small">{active.length<2
        ? 'Für eine Partie brauchst du mindestens zwei aktive Teilnehmer.'
        : active.length===2 ? 'Für 1 gegen 2 brauchst du drei aktive Spieler, für 2 gegen 2 vier.'
        : 'Für 2 gegen 2 brauchst du vier aktive Spieler.'}</p>}
      {team('a',a)}
      <div className="extra-between">
        <button type="button" className="text-button" disabled={busy} onClick={()=>setSides({a:b,b:a})}>
          <ArrowDownUp size={15}/>Seiten tauschen
        </button>
        {complete && <EncounterHint match={{id:'',a,b,score:null}} tournamentId={cup.id}/>}
      </div>
      {team('b',b)}
      <p className="hint small">{live ? 'Die Partie folgt direkt auf das laufende Spiel.' :
        'Diese Partie steht an erster Stelle, sobald der Tisch frei ist.'} Alle geplanten Spiele bleiben erhalten.
        {cup.classic && ' Das Ergebnis zählt für die persönlichen Ranglisten. Gruppenwertung und Playoffs bleiben unverändert.'}
        {cup.queue?.king && ' Der Titel bleibt bei der bisherigen Siegerseite.'}
      </p>
      <Actions><button type="submit" className="btn primary" disabled={!complete || busy}>Als Nächstes einplanen</button></Actions>
    </form>
  </Dialog>
}
