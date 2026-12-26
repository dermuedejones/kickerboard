import { useState } from 'react'
import { ArrowUpRight, Check, ChevronRight, Flag, GitFork, ListOrdered, Shuffle, Trophy, Users } from 'lucide-react'
import { classicWinner, stageName } from './classic'
import { scoringLabel, scoringName } from './elo'
import { classicFormats, GroupDraw, startClassicPhase } from './ClassicSetup'
import { GroupTables } from './ClassicTables'
import { PlayoffBracket } from './PlayoffBracket'
import { cancellationText, MatchCard } from './rounds'
import { outstanding, status } from './schedule'
import type { Tournament } from './types'
import { Confirm, Person, replace, Select, useApp } from './ui'

function Preparation({t}:{t:Tournament}) {
  const {show,session} = useApp()
  const {format,groupCount,qualifiers} = t.classic!
  return <section className="panel classic-ready">
    <div className="classic-intro">
      <span className="classic-mark"><GitFork/></span>
      <div>
        <h2>Gruppen & Playoffs</h2>
        <p>{classicFormats[format]} · {groupCount} {groupCount===1?'Gruppe':'Gruppen'} · {qualifiers} weiter pro Gruppe</p>
      </div>
      {session.admin && <button className="btn primary draw-btn" onClick={()=>show(<GroupDraw t={t}/>)}><Shuffle size={17}/>Gruppen auslosen</button>}
    </div>
    <p className="hint">In jeder Gruppe spielt jeder gegen jeden. Die Besten spielen im K.-o.-System um den Titel. {session.admin ? 'Du kannst die Auslosung vor dem Start anpassen.' : 'Die Auslosung steht noch aus.'}</p>
    <h3><Users size={17}/>Teilnehmer · {t.players.length}</h3>
    <div className="classic-people">{t.players.map(id=><Person id={id} size={30} key={id}/>)}</div>
  </section>
}

function GroupGames({t}:{t:Tournament}) {
  const {session} = useApp()
  const [filter,setFilter] = useState('')
  const [limit,setLimit] = useState(12)
  const [tables,setTables] = useState(false)
  const groups = t.classic!.groups!
  const groupOf = new Map(groups.flatMap((group,i)=>group.flat().map(id=>[id,i] as const)))
  const items = t.rounds[0].matches.map((m,i)=>({m,i,group:groupOf.get(m.a[0])!,state:status(t,m)}))
    .filter(({m,group})=>filter==='mine' ? session.playerId && [...m.a,...m.b].includes(session.playerId) : !filter || String(group)===filter)
  // Maintain the draw order within each queue, with playable games first.
  const sorted = [...items.filter(x=>x.state==='pending'), ...items.filter(x=>x.state==='postponed'), ...items.filter(x=>x.m.score)]
  return <>
    <div className="segmented classic-mobile">
      <button aria-pressed={!tables} onClick={()=>setTables(false)}>Spiele</button>
      <button aria-pressed={tables} onClick={()=>setTables(true)}>Tabellen</button>
    </div>
    <div className={'dashboard group-plan '+(tables?'view-tables':'view-games')}>
      <section>
        <div className="section-head">
          <h2>Gruppenspiele</h2>
          <Select label="Gruppe filtern" value={filter} onChange={v=>{setFilter(v);setLimit(12)}}>
            <option value="">Alle Gruppen</option>
            {session.playerId && t.players.includes(session.playerId) && <option value="mine">Meine Spiele</option>}
            {groups.map((_,i)=><option key={i} value={i}>Gruppe {String.fromCharCode(65+i)}</option>)}
          </Select>
        </div>
        <div className="match-list">
          {sorted.slice(0,limit).map(({m,i,group})=><MatchCard key={m.id} t={t} match={m} index={i} group={String.fromCharCode(65+group)}/>)}
          {sorted.length>limit && <button className="btn outline" onClick={()=>setLimit(limit+12)}>Weitere Spiele anzeigen ({sorted.length-limit})</button>}
        </div>
      </section>
      <GroupTables t={t}/>
    </div>
  </>
}

export function ClassicPlan({t}:{t:Tournament}) {
  const {data,session,show,save,busy} = useApp()
  const [view,setView] = useState<'groups'|'playoffs'>(t.rounds.length>1?'playoffs':'groups')
  if(!t.classic?.groups) return <Preparation t={t}/>
  const current = t.rounds.at(-1)!
  const played = current.matches.filter(m=>m.score).length
  const groupPhase = t.rounds.length===1
  const complete = played===current.matches.length
  const canPreview = !groupPhase || complete
  const playoffs = canPreview && view==='playoffs'
  const winner = classicWinner(t)
  const method = t.scoring?.mode ?? 'elo'
  const ranking = method === 'elo' ? 'Elo-Rangliste' : 'Rangliste · ' + scoringName(method)
  const name = stageName(t,t.rounds.length-1)
  const next = complete && !winner ? stageName(t,t.rounds.length) : ''
  const offset = t.rounds.slice(0,-1).reduce((sum,r)=>sum+r.matches.length,0)
  function advance() {
    const advanced = startClassicPhase(t)
    const matches = advanced.rounds.at(-1)!.matches
    show(<Confirm title={next+' starten?'} label="Starten"
      text={'Nach dem Start sind Korrekturen in „'+name+'“ nur möglich, wenn alle Paarungen gleich bleiben. '+matches.length+(matches.length===1?' Partie wird':' Partien werden')+' freigegeben.'}
      action={()=>save(replace(data,advanced),next+' gestartet')}/>)
  }
  function finish() {
    const pending = t.extraGames?.filter(outstanding).length ?? 0
    show(<Confirm title="Turnier beenden?" label="Beenden" danger={pending>0}
      text={(pending ? cancellationText(pending)+' ' : '') + 'Der Turniersieg und alle Ergebnisse bleiben sichtbar. Du kannst das Turnier bei Bedarf wieder öffnen.'}
      action={()=>save(replace(data,{...t,finished:true}),'Turnier beendet')}/>)
  }
  return <div className="classic-plan">
    <div className="classic-nav">
      <div className="segmented">
        <button aria-pressed={!playoffs} onClick={()=>setView('groups')}><ListOrdered size={16}/>Gruppenphase</button>
        <button aria-pressed={playoffs} disabled={!canPreview} title={canPreview?'K.-o.-Baum ansehen':'Nach allen Gruppenspielen verfügbar'} onClick={()=>setView('playoffs')}><GitFork size={16}/>Playoffs</button>
      </div>
      <a className="text-button" href={'#ranglisten/'+t.id} title={ranking} aria-label={ranking}>
        <span>{ranking}</span><span className="classic-short">{scoringLabel(method)}</span><ArrowUpRight size={16}/>
      </a>
    </div>
    <section className={'panel classic-status'+(winner?' champion':'')}>
      {winner ? <>
        <span className="classic-mark"><Trophy/></span>
        <div><h2>Turniersieger</h2><div className="classic-winners">{winner.map(id=><Person key={id} id={id} size={28}/>)}</div></div>
        {!t.finished && session.admin && <button className="btn outline classic-finish" disabled={busy} onClick={finish}><Flag size={16}/>Turnier beenden</button>}
      </> : <>
        <div className="classic-progress">
          <div><strong>{name}</strong><span>{current.matches.length ? played+' / '+current.matches.length+' gespielt' : 'Keine Spiele ausstehend'}</span></div>
          <progress value={current.matches.length?played:1} max={current.matches.length || 1} aria-label={name}/>
          {!!current.omittedGroupGames?.length && <small>{current.omittedGroupGames.length} {current.omittedGroupGames.length===1?'Gruppenspiel entfällt':'Gruppenspiele entfallen'}</small>}
        </div>
        {next && (groupPhase && !playoffs
          ? <button className="btn outline" onClick={()=>setView('playoffs')}>Playoffs ansehen<ChevronRight size={16}/></button>
          : session.admin
            ? <button className="btn primary draw-btn" disabled={busy} onClick={advance}>{next} starten<ChevronRight size={16}/></button>
            : <span className="classic-next"><Check size={16}/>{next} steht bevor</span>)}
        {!next && groupPhase && <span className="classic-next"><GitFork size={16}/>{t.classic.qualifiers} pro Gruppe weiter</span>}
      </>}
    </section>
    {!playoffs ? <GroupGames t={t}/> : <>
      <PlayoffBracket t={t}/>
      {!groupPhase && <section className="ko-games">
        <h2>{name}</h2>
        <div className="match-list">{current.matches.map((m,i)=><MatchCard key={m.id} t={t} match={m} index={offset+i}/>)}</div>
      </section>}
    </>}
  </div>
}
