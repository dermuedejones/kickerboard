import { stageName } from './classic'
import { EncounterStack } from './EncounterHint'
import { useLiveMatch } from './goalFeed'
import { useState } from 'react'
import { Check, CircleX, Clock, Crown, ListOrdered, Pause, Pencil, Play, Shuffle, SkipForward, SlidersHorizontal, Square } from 'lucide-react'
import { defendingSide, extraGameCount, latestResult, needsLateEntry, outstanding, queued, redrawTargets, remainingTime, rollingRound, scheduled, status } from './schedule'
import { TournamentEditor, formats, kingStrategies, minimum, strategies } from './planning'
import { cancellationText, canScore, EndRound, MatchList, ownOpenGame, ScoreEditor } from './rounds'
import { Actions, Confirm, Dialog, Empty, modeName, Person, prettyDate, replace, Select, useApp } from './ui'
import { displayName } from './policy'
import { Reaction } from './ReactionsPanel'
import { DeleteGameButton } from './DeleteGame'
import { PrintButton } from './PrintButton'
import type { Match, Tournament } from './types'

const labels = {played:'Gespielt',pending:'Offen',removed:'Ergebnis entfernt',postponed:'Verschoben',skipped:'Übersprungen',cancelled:'Abgesagt'}
export function AllGames({t}:{t:Tournament}) {
  const {session,show,players,data,save} = useApp()
  const [filter,setFilter] = useState('all')
  const [who,setWho] = useState('')
  const [roundFilter,setRoundFilter] = useState('')
  const extras = t.extraGames ?? []
  const extraOnly = !!extras.length && roundFilter === ':extra'
  const roundNumbers = new Map(t.rounds.map((r,i)=>[r.id,i+1]))
  const selectedRound = roundNumbers.get(roundFilter)
  const ready = queued(t)
  const live = useLiveMatch(ready[0])
  const showQueue = t.queue?.mode === 'rolling' || ready.some(m=>m.extra)
  const groupNames = new Map(t.classic?.groups?.flatMap((g,i)=>g.flat().map(id=>[id,'Gruppe '+String.fromCharCode(65+i)] as const)))
  const phase = (i:number) => t.classic ? stageName(t,i) : 'Runde '+(i+1)
  const positions = new Map(ready.map((m,i)=>[m.id,i+1]))
  // Extra games have independent numbers. Sorting the queue must never
  // renumber fixtures or make an extra look like a group or playoff game.
  const entries = t.rounds.flatMap((round,r) => round.matches.map((m,i)=>({date:round.date,round:r+1,local:i+1,m})))
  extras.forEach((m,i)=>entries.push({date:m.date,round:roundNumbers.get(m.roundId ?? '') ?? 0,local:i+1,m}))
  const items = entries.map((item,i)=>({...item,n:i+1}))
    .filter(({m,round})=>(extraOnly ? m.extra : !selectedRound || round === selectedRound) && (filter === 'all' || status(t,m) === filter) && (!who || [...m.a,...m.b].includes(who)))
    .sort((a,b)=>{
      const priority = (m:Match) => ({pending:0,removed:1,postponed:2,played:3,skipped:4,cancelled:5})[status(t,m)]
      return priority(a.m)-priority(b.m) ||
        (positions.get(a.m.id) ?? ready.length+1) - (positions.get(b.m.id) ?? ready.length+1) ||
        (a.m.score ? (b.m.playedAt || 0)-(a.m.playedAt || 0) || b.n-a.n : a.n-b.n)
    })
  function skip(match:Match) {
    const updated = match.extra
      ? {...t, extraGames:extras.map(m=>m.id===match.id?{...m,skipped:true}:m)}
      : {...t, rounds:t.rounds.map(r=>({...r,matches:r.matches.map(m=>m.id===match.id?{...m,skipped:true}:m)}))}
    show(<Confirm title="Spiel überspringen?" text="Die Partie bleibt im Verlauf sichtbar und zählt nicht für die Wertung." label="Überspringen" action={()=>save(replace(data,updated),'Spiel übersprungen')}/>)
  }
  return <section className="panel game-history">
    <div className="filters">
      <h2>Alle Spiele <small>{items.length}</small></h2>
      {(t.rounds.length>1 || !!extras.length && !!t.rounds.length) && <Select label="Nach Runde filtern" value={selectedRound || extraOnly ? roundFilter : ''} onChange={setRoundFilter}>
        <option value="">Alle Runden</option>
        {!!extras.length && <option value=":extra">Zusatzspiele</option>}
        {t.rounds.map((r,i)=><option key={r.id} value={r.id}>{phase(i)}</option>)}
      </Select>}
      <Select label="Spielstatus" value={filter} onChange={setFilter}><option value="all">Alle Status</option>
        {Object.entries(labels).map(([v,n])=><option key={v} value={v}>{n}</option>)}
      </Select>
      <Select label="Nach Spieler filtern" value={who} onChange={setWho}><option value="">Alle Spieler</option>
        {t.players.map(id=><option value={id} key={id}>{displayName(players.get(id)!)}</option>)}
      </Select>
    </div>
    {items.length ? <table className="games-table"><thead><tr><th>Spiel</th><th>Team A</th><th>Ergebnis</th><th>Team B</th><th>Status</th></tr></thead>
      <tbody>{items.map(({m,date,round,n,local})=>{
        const state = status(t,m)
        const edit = canScore(t,m,session)
        const position = showQueue && positions.get(m.id)
        const counting = live?.matchId===m.id
        const score = counting ? live.score : m.score
        return <tr key={m.id}>
          <td><b>{m.extra ? 'Z'+local : '#'+n}</b><small>{m.extra ? 'Zusatzspiel' : round===1 && t.classic ? groupNames.get(m.a[0]) : phase(round-1)}{!m.extra && !t.classic && round>1 && ' · Spiel '+local} · {prettyDate(date)}</small>
            <small>{modeName(m)}</small>
            {m.score ? <PrintButton job={{kind:'match',t,match:m}} compact className="print-match"/> : <DeleteGameButton t={t} match={m}/>}
          </td>
          <td>{m.a.map(id=><Person key={id} id={id} size={27}/>)}</td>
          <td><EncounterStack match={m}>{edit ? <button className={session.canAdmin && !ownOpenGame(m,session)?'result-button admin-score':'result-button'} title={m.score?'Ergebnis bearbeiten':'Ergebnis eintragen'} onClick={()=>show(<ScoreEditor t={t} match={m}/>)}>
            <Pencil size={14}/>{score ? score.join(' : ') : 'Eintragen'}
          </button> : session.admin && needsLateEntry(t,m) ?
            <button type="button" className="late-score" title="Ergebnis nachtragen" onClick={()=>show(<ScoreEditor t={t} match={m}/>)}>Nachtragen</button>
            : <strong>{score ? score.join(' : ') : '– : –'}</strong>}</EncounterStack></td>
          <td>{m.b.map(id=><Person key={id} id={id} size={27}/>)}</td>
          <td><span className={'game-state ' + state}>{state === 'played' ? <Check size={14}/> : state==='removed' ? <Pencil size={14}/> : state==='postponed' ? <Pause size={13}/> : state==='skipped' ? <SkipForward size={14}/> : state==='cancelled' ? <CircleX size={14}/> : <Clock size={14}/>}
            {counting ? score?.includes(5) ? 'Bestätigung offen' : 'Live' : position ? 'Warteschlange ' + position : labels[state]}</span>
            <Reaction kind="match" id={m.id} label={m.extra ? 'Zusatzspiel Z'+local : 'Spiel '+n}/>
            {session.admin && (!t.classic || m.extra) && !t.finished && ['pending','postponed'].includes(state) && <button className="skip" onClick={()=>skip(m)}>Überspringen</button>}
          </td>
        </tr>
      })}</tbody></table> : <Empty title="Keine Spiele" text="Für diese Auswahl gibt es bisher keine Partien."/>}
  </section>
}

function RedrawQueue({t}:{t:Tournament}) {
  const {action, busy, data, players} = useApp()
  const [keepFirst,setKeepFirst] = useState(false)
  const [includePostponed,setIncludePostponed] = useState(false)
  const q = t.queue!
  const round = rollingRound(t)!
  const first = scheduled(t)[0]
  const active = t.players.filter(id=>!t.paused?.includes(id))
  const postponed = round.matches.filter(m=>status(t,m)==='postponed').length
  const pending = round.matches.filter(m=>status(t,m)==='pending').length
  const count = redrawTargets(t,{keepFirst,includePostponed}).size
  const names = (ids:string[]) => ids.map(id=>displayName(players.get(id)!)).join(', ')
  const needed = minimum[q.format]
  const submit = () => action('round',{
    tournamentId:t.id,action:'redraw',version:data.version,keepFirst,includePostponed,
  }, count===1 ? 'Ein Spiel neu ausgelost' : count + ' Spiele neu ausgelost')
  return <Dialog title="Warteschlange neu auslosen" hint={'Runde ' + (t.rounds.indexOf(round)+1) + ' · ' + formats[q.format] + ' · ' + (q.king ? kingStrategies : strategies)[q.strategy]}>
    <div className="redraw-pool">
      <strong>{active.length} aktive Spieler</strong>
      {active.length>0 && <p>{names(active)}</p>}
    </div>
    {q.king && <p className="hint small">Die Siegerseite der letzten gewerteten Partie bleibt am Tisch, solange alle auf dieser Seite aktiv sind.</p>}
    {first && pending+postponed>1 && <label className="redraw-option">
      <input type="checkbox" checked={keepFirst} onChange={e=>setKeepFirst(e.target.checked)}/>
      <span>Erstes Spiel behalten<small>{names(first.a)} gegen {names(first.b)}</small></span>
    </label>}
    {postponed>0 && <label className="redraw-option">
      <input type="checkbox" checked={includePostponed} onChange={e=>setIncludePostponed(e.target.checked)}/>
      <span>Verschobene Spiele einbeziehen ({postponed})<small>Die reservierten Paarungen werden durch Spiele mit aktiven Spielern ersetzt.</small></span>
    </label>}
    {active.length<needed ? <p className="alert" role="alert">Für diese Spielform müssen mindestens {needed} Spieler aktiv sein.</p> :
      <p className="hint" role="status">{count===0 ? 'Keine Spiele zum Auslosen ausgewählt.' :
        (count===1 ? 'Eine Paarung wird' : count + ' Paarungen werden') + ' neu ausgelost. Ergebnisse und übersprungene Spiele bleiben erhalten.'}
        {!q.running && ' Die Spielplanung bleibt pausiert.'}</p>}
    <Actions><button className="btn primary" disabled={busy || count===0 || active.length<needed} onClick={submit}>
      <Shuffle size={16}/>Neu auslosen
    </button></Actions>
  </Dialog>
}

export function Queue({t,turn}:{t:Tournament,turn?:Match}) {
  const {session,show,data,busy,action,players} = useApp()
  const q = t.queue!
  const round = rollingRound(t)
  const number = round ? t.rounds.indexOf(round)+1 : t.rounds.length+1
  const matches = scheduled(t)
  const all = t.rounds.flatMap(r=>r.matches)
  const total = all.filter(m=>m.score).length
  const played = round?.matches.filter(m=>m.score).length ?? 0
  const active = !!round || q.running
  const last = t.rounds.at(-1)
  const latest = session.admin && last && latestResult(last.matches)
  const closingRegular = !active && last ? last.matches.filter(outstanding).length : 0
  const closing = closingRegular + (!active && last ? extraGameCount(t,last) : 0)
  const open = round?.matches.filter(outstanding).length ?? 0
  const defender = q.king && defendingSide(round)
  const defending = defender && matches[0] && defender.ids.every(id=>matches[0][defender.side].includes(id))
  const waiting = q.king && open>0 && !matches.length
  const earlier = all.filter(outstanding).length - open - closingRegular
  const capped = q.limit>0 && total>=q.limit
  const reserved = q.limit>0 && all.filter(m=>!m.skipped).length-closingRegular>=q.limit
  const ready = t.players.filter(id=>!t.paused?.includes(id)).length>=minimum[q.format]
  const time = remainingTime(q)
  const end = q.startedAt !== null && q.minutes ? new Date(q.startedAt+(q.pausedMs ?? 0)+q.minutes*60000) : null
  const state = capped ? 'Spiellimit erreicht' : time===0 ? 'Zeit abgelaufen' : q.running ? 'Aktiv' : 'Pausiert'
  const controls = (command:'start'|'pause'|'resume') => action('round',{tournamentId:t.id,action:command,version:data.version},
    {start:'Runde gestartet',pause:'Spielplanung pausiert',resume:'Runde fortgesetzt'}[command])
  function start() {
    if (!closing) return controls('start')
    show(<Confirm title={'Runde ' + number + ' starten?'}
      text={'Mit dem Start endet Runde ' + (number-1) + '. ' + cancellationText(closing)}
      label="Runde starten" action={()=>controls('start')}/>)
  }
  const emptyTitle = waiting ? 'Partie verschoben' : capped ? state : !active ? 'Bereit für Runde ' + number :
    time===0 ? state : !q.running ? 'Spielplanung pausiert' : 'Keine offenen Spiele'
  const emptyHint = waiting ? 'Die Partie wartet, bis alle Beteiligten wieder aktiv sind. Du findest sie unter „Alle Spiele“.' :
    capped ? 'Neue Spiele sind nach einer Erhöhung des Turnierlimits möglich.' :
    !active && q.king && ready ? 'Zu Beginn jeder Runde wird neu ausgelost. Danach bleibt nur die Siegerseite der zuletzt gewerteten Partie am Tisch.' :
    reserved ? 'Alle verbleibenden Plätze sind für offene oder verschobene Spiele reserviert. Du findest sie unter „Alle Spiele“.' :
    !active ? (!ready ? 'Für diese Spielform fehlen aktive Spieler.' : session.admin ?
      'Starte die Runde, um die Warteschlange automatisch zu füllen.' : 'Die Turnierleitung startet die nächste Runde.') :
    time===0 ? 'Die Zeit für diese Runde ist abgelaufen.' :
    !q.running ? 'Beim Fortsetzen wird die Warteschlange wieder gefüllt.' :
    'Sobald genügend Spieler aktiv sind, werden neue Spiele ausgelost.'
  return <section className="rounds">
    <div className="section-head rolling-head">
      <div className="rolling-title">
        <h2>{active ? 'Runde ' + number : q.king ? 'König des Tisches' : 'Warteschlange'}</h2>
        {active && <span className={'round-status' + (q.running ? ' on' : '')}>{state}</span>}
      </div>
      {session.admin && !t.finished && <div className="rolling-actions">
        <button className="icon-btn" title="Spielplanung" aria-label="Spielplanung" onClick={()=>show(<TournamentEditor t={t}/>)}><SlidersHorizontal size={17}/></button>
        {!active ? <button className="btn primary draw-btn" disabled={busy || !ready || reserved} onClick={start}>
          <Play size={16}/>Runde starten
        </button> : <>
          {round && <button className={'btn draw-btn ' + (q.running ? 'outline' : 'primary')} disabled={busy || !q.running && (capped || time===0)}
            onClick={()=>controls(q.running ? 'pause' : 'resume')}>
            {q.running ? <Pause size={15}/> : <Play size={16}/>}{q.running ? 'Pausieren' : 'Fortsetzen'}
          </button>}
          <button className="btn draw-btn outline" disabled={busy} onClick={()=>show(<EndRound t={t} round={round}/>)}><Square size={14}/>Runde beenden</button>
        </>}
      </div>}
    </div>
    <div className="queue-summary">
      <div className="queue-note">{q.king ? <Crown size={17}/> : <ListOrdered size={16}/>}<span>
        {q.king ? <>
          {active && <strong>König des Tisches · </strong>}{formats[q.format]}
          {active && ' · ' + played + ' gespielt'}
          {defending && <> · <span style={{overflowWrap:'anywhere'}}>{defender.ids.map(id=>displayName(players.get(id)!)).join(' & ')} {defender.ids.length===1 ? 'bleibt' : 'bleiben'} am Tisch</span></>}
        </> : active ? played + ' gespielt · ' + matches.length + ' von ' + q.window + ' in der Warteschlange' : 'Vorschau · ' + q.window + (q.window===1 ? ' Spiel' : ' Spiele')}
        {q.limit>0 && ' · Turnier ' + total + '/' + q.limit}
        {end && q.running && ' · bis ' + end.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})}
        {round && !q.running && time!==null && time>0 && ' · noch ' + Math.ceil(time/60000) + ' Min.'}
        {latest && <> · <button className="last-result" type="button" aria-label="Letztes Ergebnis bearbeiten"
          onClick={()=>show(<ScoreEditor t={t} match={latest}/>)}>
          Zuletzt {latest.score!.join(':')} <Pencil size={13}/>
        </button></>}
      </span></div>
      {session.admin && !t.finished && round && open>0 && !capped && time!==0 &&
        <button className="text-button" aria-label="Warteschlange neu auslosen" disabled={busy} onClick={()=>show(<RedrawQueue t={t}/>)}>
          <Shuffle size={16}/>Neu auslosen
        </button>}
    </div>
    {round && !q.running && matches.length>0 && <p className="hint small">Ergebnisse können weiter eingetragen werden. Die Warteschlange wird gerade nicht aufgefüllt.</p>}
    {!active && last?.ended && <p className="hint small">Runde {t.rounds.length} beendet{last.ended==='time' && ' · Zeit abgelaufen'} · {last.matches.filter(m=>m.score).length} gespielt · {last.matches.filter(m=>m.cancelled).length} abgesagt</p>}
    {closing>0 && <p className="hint small">In Runde {t.rounds.length} sind noch Spiele offen. Du kannst sie bis zum Start der nächsten Runde unter „Alle Spiele“ werten.</p>}
    {earlier>0 && !reserved && <p className="hint small">Unter „Alle Spiele“ findest du {earlier===1 ? 'ein ausstehendes Spiel' : earlier + ' ausstehende Spiele'} aus früheren Runden.</p>}
    {round && <MatchList key={round.id} t={t} round={round} matches={matches} turn={turn}/>}
    {!matches.length && <div className="panel"><Empty title={emptyTitle} text={emptyHint}/></div>}
  </section>
}
