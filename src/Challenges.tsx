import { useState } from 'react'
import { Check, Swords, X } from 'lucide-react'
import { displayName } from './policy'
import { EncounterHint } from './EncounterHint'
import { EndRound, MatchList } from './rounds'
import { outstanding } from './schedule'
import { Person, Select, useApp } from './ui'
import type { Match, Tournament } from './types'
import './challenges.css'

export function Challenges({t,turn}:{t:Tournament,turn?:Match}) {
  const {session,busy,action,players,show}=useApp()
  const [picked,setPicked]=useState('')
  const player=session.playerId
  const offer=t.invitation
  const active=t.players.filter(id=>!t.paused?.includes(id))
  const candidates=active.filter(id=>id!==player)
  const target=candidates.includes(picked)?picked:candidates[0]
  const send=(command:'invite'|'accept'|'cancel')=>action('player/challenge',
    {tournamentId:t.id,command,to:target,id:offer?.id},
    {invite:'Herausforderung gesendet',accept:'Die Partie kann beginnen',cancel:'Einladung beendet'}[command])
  const open=t.rounds.find(r=>r.matches.some(outstanding))
  const extras=t.extraGames?.some(outstanding)
  const last=t.rounds.findLast(r=>r.matches.some(m=>m.score))
  const canInvite=player && active.includes(player)
  const invited=offer && player===offer.to
  return <section className="challenge-board">
    <div className="section-head">
      <h2>Herausforderungen</h2>
      {open && session.admin && <button className="btn outline" disabled={busy}
        onClick={()=>show(<EndRound t={t} round={open}/>)}>Runde beenden</button>}
    </div>
    {open ? <>
      <h3>Runde {t.rounds.indexOf(open)+1} · Einzel</h3>
      <MatchList key={open.id} t={t} round={open} matches={open.matches} turn={turn}/>
    </> : <div className="panel duel-invite">
      <div className="duel-cap"><Swords size={19}/>Einzel · 5 Tore</div>
      {offer ? <>
        <h3>{invited?'Du wurdest herausgefordert!':player===offer.from?'Einladung gesendet':'Zusage ausstehend'}</h3>
        <div className="duel-pair">
          <Person id={offer.from}/>
          <span className="encounter-stack">
            <b>VS</b>
            <EncounterHint tournamentId={t.id} match={{id:offer.id,a:[offer.from],b:[offer.to],score:null}}/>
          </span>
          <Person id={offer.to}/>
        </div>
        {invited && <p>Mit deiner Zusage startet eine gewertete Partie. Nur das bestätigte Ergebnis zählt für die Tabelle.</p>}
        {(player===offer.from || invited || session.admin) && <div className="duel-actions">
          <button type="button" className="btn outline" disabled={busy} onClick={()=>send('cancel')}>
            <X size={15}/>{invited?'Ablehnen':player===offer.from?'Zurückziehen':'Einladung aufheben'}
          </button>
          {invited && <button type="button" className="btn primary" disabled={busy} onClick={()=>send('accept')}>
            <Check size={16}/>Annehmen
          </button>}
        </div>}
      </> : canInvite && target ? <>
        <h3>Wen forderst du heraus?</h3>
        <p>{extras?'Nach der Zusage steht euer Duell hinter den Zusatzspielen.':'Nach der Zusage spielt ihr direkt gegeneinander.'} Das Ergebnis zählt für die Tabelle.</p>
        <Select label="Gegner auswählen" value={target} onChange={setPicked}>
          {candidates.map(id=><option key={id} value={id}>{displayName(players.get(id)!)}</option>)}
        </Select>
        <button type="button" className="btn primary" disabled={busy} onClick={()=>send('invite')}><Swords size={17}/>Herausfordern</button>
      </> : <>
        <h3>{extras?'Noch keine Herausforderung':'Der Tisch ist frei'}</h3>
        <p>{player && t.paused?.includes(player)?'Beende deine Pause, um wieder mitzuspielen.':
          active.length<2?'Für ein Duell müssen zwei Spieler aktiv sein.':
          'Aktive Teilnehmer können von ihrem Spielerprofil aus eine Herausforderung senden. Nach der Zusage startet das Spiel.'}</p>
      </>}
    </div>}
    {last && <><h3>Zuletzt gespielt · Runde {t.rounds.indexOf(last)+1}</h3>
      <MatchList key={last.id} t={t} round={last} matches={last.matches.filter(m=>m.score).slice(-1)}/>
    </>}
  </section>
}
