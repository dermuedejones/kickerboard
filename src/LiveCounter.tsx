import { useState } from 'react'
import { ArrowLeftRight, Check, Plus, Trophy, Undo2 } from 'lucide-react'
import { displayName } from './policy'
import { EncounterHint } from './EncounterHint'
import { useApp } from './ui'
import type { ScoreChange } from './types'
import type { Side, useGoalControl } from './goalFeed'
import type { ReactNode } from 'react'
import './liveCounter.css'

export function LiveCounter({feed,change,team}:{
  feed:ReturnType<typeof useGoalControl>,change:Omit<ScoreChange,'score'>,team:(side:Side)=>ReactNode
}) {
  const {players,saveScore,busy}=useApp()
  const [flip,setFlip]=useState(false)
  const {board,offline,writing,error,send}=feed
  if (feed.stale) return <p className="alert" role="alert">Die Partie am Tisch hat gewechselt. Schließe das Fenster und prüfe den Spielplan.</p>
  if (!board) return <p className="hint" role="status">{offline?'Verbindung unterbrochen. Neuer Versuch läuft …':'Live-Spielstand wird geladen …'}</p>
  const {goals,score,revision}=board
  const locked=busy || writing || offline
  const done=score.includes(5)
  const sides:Side[]=flip?['b','a']:['a','b']
  const names=(side:Side)=>change.match[side].map(id=>displayName(players.get(id)!)).join(' & ')
  const label=done?'Sieg für '+names(score[0]===5?'a':'b'):score.includes(4)?(score[0]===score[1]?'Entscheidungstor':'Matchball'):'Zuerst 5 Tore'
  return <div className="live-counter">
    <div className="live-caption" role="status">
      {done?<Trophy size={17}/>:<i/>}<span>{offline?'Verbindung unterbrochen':label}</span>
      <EncounterHint match={change.match} flip={flip}/>
    </div>
    <div className="counter-pair">
      {sides.map(side=>{
        const count=score[side==='a'?0:1]
        return <button key={side} type="button" className={'goal-pad side-'+side}
          aria-label={'Tor für '+names(side)} disabled={locked||done} data-won={count===5}
          onClick={()=>send(side)}>
          <span aria-hidden="true" className="goal-letter">{side.toUpperCase()}</span>
          {team(side)}
          <b className="big-score" key={count}>{count}</b>
          <span className="goal-progress" aria-hidden="true">
            {[0,1,2,3,4].map(n=><i key={n} data-hit={n<count}/>)}
          </span>
          <span className="goal-plus">{done ? count===5?<><Trophy size={16}/>Sieg</>:'Endstand' : <><Plus size={19}/>1 Tor</>}</span>
        </button>
      })}
    </div>
    <output className="goal-track" aria-live="polite" aria-label="Torfolge">
      <span>{goals.length?'Torfolge':'Tippe auf ein Team, um ein Tor zu zählen.'}</span>
      {goals.map((side,i)=><b key={i} className={'side-'+side} title={names(side)} aria-label={(i+1)+'. Tor für '+names(side)}>{side.toUpperCase()}</b>)}
    </output>
    <div className="goal-tools">
      <button type="button" className="btn outline" disabled={!goals.length||locked} onClick={()=>send('undo')}><Undo2 size={16}/>Tor zurück</button>
      <button type="button" className="btn outline" disabled={locked} onClick={()=>setFlip(!flip)}><ArrowLeftRight size={16}/>Seiten tauschen</button>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {done?<div className="score-submit">
      <button type="button" className="btn primary" disabled={locked} onClick={()=>saveScore({...change,score,liveRevision:revision})}>
        <Check size={18}/>{(flip?[score[1],score[0]]:score).join(':')} bestätigen
      </button>
    </div>:<p className="hint small">Alle sehen den Zwischenstand. Erst nach der Bestätigung zählt das Ergebnis für die Tabelle.</p>}
  </div>
}
