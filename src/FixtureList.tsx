import { useState } from 'react'
import { ChevronDown, Pencil, Radio, UserRound } from 'lucide-react'
import { Reaction } from './ReactionsPanel'
import { DeleteGameButton } from './DeleteGame'
import { ScoreEditor, ScoreSide } from './ScoreEditor'
import { EncounterStack } from './EncounterHint'
import { canScore, ownOpenGame } from './scoreAccess'
import { TurnCall } from './notifications'
import { queued, status } from './schedule'
import { useLiveMatch } from './goalFeed'
import { modeName, Person, useApp } from './ui'
import type { Match, Round, Tournament } from './types'

const labels = {
  pending:'Offen', played:'Gespielt', removed:'Ergebnis entfernt', postponed:'Verschoben',
  skipped:'Übersprungen', cancelled:'Abgesagt',
}

type ListProps = {
  t:Tournament, round:Round, matches:Match[], turn?:Match, layout:'compact'|'focus'
}

function Fixture({t,m,n,now,featured,call}:{
  t:Tournament,m:Match,n:number,now:boolean,featured:boolean,call:boolean
}) {
  const {session,show} = useApp()
  const live=useLiveMatch(m)
  const state = status(t,m)
  const editable = canScore(t,m,session)
  const own = ownOpenGame(m,session)
  const admin = session.canAdmin && !own
  const label = 'Spiel ' + n
  const edit = m.score ? 'Ergebnis bearbeiten' : 'Ergebnis eintragen'
  const reaction = <Reaction kind="match" id={m.id} label={label}/>
  const remove = <DeleteGameButton t={t} match={m}/>
  const separateStatus = state!=='played' && state!=='pending'
  const sides = [m.a,m.b].map((ids,i)=>featured
    ? <ScoreSide key={i} ids={ids} opponents={i===0?m.b:m.a}/>
    : <span className="fixture-team" key={i}>{ids.map(id=><Person key={id} id={id} size={26} compact/>)}</span>)
  return <article className={'match-card fixture '+(featured?'featured':'fixture-row')+
      (state==='pending'?' open-match':'')+(admin?' admin-score':'')}
    data-now={now} data-own={own} aria-label={label+' · '+modeName(m)+' · '+labels[state]}>
    {featured ? <div className="fixture-cap">
      <strong><Radio size={16}/>Jetzt am Tisch</strong>
      <span>{label} · {modeName(m)}</span>{reaction}{remove}
    </div> : <div className="fixture-id" data-status={separateStatus}>
      <span>#{n}</span>{now ? <strong>Jetzt</strong> : state==='pending' && own ? <strong>Du</strong> :
        <small>{state==='pending'||state==='played' ? m.a.length+' vs '+m.b.length : labels[state]}</small>}
    </div>}
    <div className="fixture-teams">
      {sides[0]}
      {m.score ? <span className="fixture-result">
        <b data-win={m.score[0]===5}>{m.score[0]}</b> : <b data-win={m.score[1]===5}>{m.score[1]}</b>
      </span> : <EncounterStack match={m}>
        {live ? <span className="live-digits">{live.score.join(':')}</span> : <span className="fixture-vs">VS</span>}
      </EncounterStack>}
      {sides[1]}
    </div>
    {editable && <button className="fixture-edit" type="button" aria-label={label+' – '+edit} title={edit}
      onClick={()=>show(<ScoreEditor t={t} match={m}/>)}>
      <Pencil size={15}/>{featured && (live?'Live zählen':edit)}
    </button>}
    {!featured && <>{reaction}{remove}</>}
    {call && session.playerId && <div className="fixture-call" aria-live="polite">
      <TurnCall key={session.playerId+'/'+m.id} playerId={session.playerId} t={t} match={m} inline/>
    </div>}
  </article>
}

// Use the server's queue order and the actual round numbers even when filtering.
// The first visible match in a past round is not necessarily at the table.
export function FixtureList({t,round,matches,turn,layout}:ListProps) {
  const {session} = useApp()
  const [mine,setMine] = useState(false)
  const [collapsed,setCollapsed] = useState(false)
  const player = session.playerId
  const current = !t.finished ? queued(t)[0] : undefined
  const numbers = new Map(round.matches.map((m,i)=>[m.id,i+1]))
  const pending:Match[] = [], other:Match[] = [], played:Match[] = []
  for (const m of matches) {
    if (m.score) played.push(m)
    else if (status(t,m)==='pending') pending.push(m)
    else other.push(m)
  }
  const first = pending[0] && pending[0]===current ? current : undefined
  const feature = layout==='focus' ? first : undefined
  const wait = feature ? pending.slice(1) : pending
  const personal = player ? wait.filter(m=>ownOpenGame(m,session)) : []
  const filter = !!personal.length && personal.length<wait.length
  const filtered = mine && filter
  const card = (m:Match)=><Fixture key={m.id} t={t} m={m} n={numbers.get(m.id)!}
    now={m===current} featured={m===feature} call={m===turn}/>
  return <div className="fixture-list">
    {turn && !matches.includes(turn) && player && <div aria-live="polite">
      <TurnCall key={player+'/'+turn.id} playerId={player} t={t} match={turn}/>
    </div>}
    {feature && card(feature)}
    {wait.length>0 && <>
      {(feature || filter) && <div className="fixture-head">
        <h3>{feature?'Danach':'Offene Spiele'} <span>· {filtered?personal.length:wait.length}</span></h3>
        {filter && <button type="button" aria-pressed={filtered} onClick={()=>setMine(!filtered)}>
          <UserRound size={14}/>{filtered?'Alle zeigen':'Nur meine ('+personal.length+')'}
        </button>}
      </div>}
      <div className="fixture-group">{(filtered?personal:wait).map(card)}</div>
    </>}
    {other.length>0 && <><h3>Weitere Partien</h3><div className="fixture-group">{other.map(card)}</div></>}
    {played.length>0 && <section>
      <button className="played-toggle" aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>
        Gespielt <span>· {played.length}</span><ChevronDown size={16}/>
      </button>
      {!collapsed && <div className="fixture-group">{played.map(card)}</div>}
    </section>}
  </div>
}
