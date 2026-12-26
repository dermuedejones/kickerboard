import { gameRounds } from './schedule'
import { useMemo, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { aggregateEncounters, encounterKey } from './encounters'
import { displayName } from './policy'
import { Avatar, Empty, modeName, prettyDate, useApp } from './ui'
import type { Match, RankingMode } from './types'
import './encounterList.css'

function TeamNames({ids}:{ids:string[]}) {
  const {players} = useApp()
  return <span className="pair-players">{ids.map(id=>{
    const player = players.get(id)!
    return <span key={id} title={player.name}><Avatar player={player} size={28}/><b>{displayName(player)}</b></span>
  })}</span>
}

export function EncounterList({matches,mode}:{matches:Match[],mode:RankingMode}) {
  const {data,players} = useApp()
  const [query,setQuery] = useState('')
  const encounters = useMemo(()=>{
    const size = mode==='single'?1:mode==='double'?2:0
    const entries = aggregateEncounters(matches,data.players).filter(e=>!size || e.a.length===size || e.b.length===size)
    const name = (id:string) => displayName(players.get(id)!)
    const byName = (a:string,b:string) => name(a).localeCompare(name(b),'de')
    const result = entries.map(e=>{
      const a = [...e.a].sort(byName)
      const b = [...e.b].sort(byName)
      const side = byName(a[0],b[0]) <= 0 ? 0 : 1
      const names = [...a,...b].map(id=>name(id)+' '+players.get(id)!.name).join(' ').toLocaleLowerCase('de')
      return {key:e.key, decider:e.decider, a:side?b:a, b:side?a:b, score:[e.score[side],e.score[1-side]],
        goals:[e.goals[side],e.goals[1-side]], played:e.played, names, history:[] as {match:Match,day:string,cup:string}[]}
    })
    const index = new Map(result.map(e=>[e.key,e]))
    const selected = new Set(matches)
    for (const cup of data.tournaments) for (const round of gameRounds(cup)) for (const match of round.matches) {
      if (!selected.has(match) || !match.score || match.skipped || match.cancelled || match.scoreRemoved) continue
      index.get(encounterKey(match))?.history.push({match,day:round.date,cup:cup.name})
    }
    return result.sort((x,y)=>byName(x.a[0],y.a[0]) || byName(x.b[0],y.b[0]))
  },[mode,matches,data,players])
  const terms = query.toLocaleLowerCase('de').trim().split(/\s+/)
  const shown = encounters.filter(e=>terms.every(term=>e.names.includes(term)))
  const total = shown.reduce((n,e)=>n+e.played,0)

  return <section className="pair-list" aria-label="Begegnungsstände">
    <div className="pair-tools">
      <strong aria-live="polite">{shown.length} {shown.length===1?'Begegnung':'Begegnungen'} · {total} {total===1?'Spiel':'Spiele'}</strong>
      <label><Search size={16}/><input aria-label="Spieler suchen" placeholder="Spieler suchen" type="search" value={query} onChange={event=>setQuery(event.target.value)}/></label>
    </div>
    {!shown.length && <Empty title="Keine Begegnungen" text={query ? 'Prüfe deine Suche oder ändere die Filter.' : 'Für diese Auswahl gibt es bisher keine gewerteten Spiele.'}/>}
    {shown.map(({key,a,b,goals,score,played,history,decider})=>
      <details className="encounter-row" key={key}>
        <summary>
          <span className="pair-meta">{modeName({a,b})} · {played} {played===1?'Spiel':'Spiele'}</span>
          <TeamNames ids={a}/>
          <strong className="pair-score"><span>{score.join(':')}</span><small>Tore {goals.join(':')}</small></strong>
          <TeamNames ids={b}/>
          <ChevronDown size={18} aria-hidden="true"/>
        </summary>
        <div className="pair-results">
          {decider && <p>Bei Torgleichheit entscheidet der alphabetisch erste Spielername. Hier ist das <strong>{players.get(decider)!.name}</strong>.</p>}
          {history.map(({match,cup,day})=><div key={match.id}>
            <span>{cup}</span><time dateTime={day}>{prettyDate(day)}</time>
            <b>{(a.includes(match.a[0]) ? match.score! : [...match.score!].reverse()).join(':')}</b>
          </div>)}
        </div>
      </details>)}
  </section>
}
