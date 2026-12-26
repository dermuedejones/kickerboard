import { useMemo, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleX, Pencil, Plus, RotateCw, Shuffle, Square, Trash2, Users, User, UserRoundPlus, SlidersHorizontal } from 'lucide-react'
import { validateRound } from './draw'
import { Reaction } from './ReactionsPanel'
import { DeleteGameButton } from './DeleteGame'
import { Actions, Confirm, Dialog, Empty, linkTo, modeName, Person, prettyDate, replace, Select, uid, useApp } from './ui'
import { today } from './seed'
import type { DrawMode, Match, Player, Tournament, Round } from './types'

import { extraGameCount, outstanding, roundsBeforeStart, scheduleRound, status } from './schedule'
import { formats, minimum, strategies } from './planning'
import { canScore, ownOpenGame } from './scoreAccess'
import { ScoreEditor, ScoreSide } from './ScoreEditor'
import { EncounterHint, EncounterStack } from './EncounterHint'
import { TurnCall } from './notifications'
import { useLayout } from './LayoutPicker'
import { FixtureList } from './FixtureList'
import { useLiveMatch } from './goalFeed'
import './drawEditor.css'
import './deleteLocations.css'

export { ScoreEditor }

export { canScore, ownOpenGame }
function Team({ids, compact = false}: {ids:string[], compact?:boolean}) {
  return <span className="team">{ids.map(id => <Person key={id} id={id} compact={compact} size={ids.length === 2 ? 35 : 40}/>)}</span>
}

export function MatchCard({match:m, index, t, group, turn=false, compact=false}: {
  match:Match,index:number,t:Tournament,group?:string,turn?:boolean,compact?:boolean
}) {
  const {show,session} = useApp()
  const editable = canScore(t,m,session)
  const live = useLiveMatch(m)
  const state = status(t,m)
  const icon = m.a.length !== m.b.length ? <UserRoundPlus/> : m.a.length === 1 ? <User/> : <Users/>
  const type = m.a.length !== m.b.length ? 'mixed' : m.a.length === 1 ? 'single' : 'double'
  const edit = () => show(<ScoreEditor match={m} t={t}/>)
  const label = (m.extra ? 'Zusatzspiel Z' : 'Spiel ') + (index+1)
  const reaction = <Reaction kind="match" id={m.id} label={label}/>
  const playedIcon = editable ? <Pencil size={14}/> : <CircleCheck size={15}/>
  const tag = compact ? <span className="scored" title={'Spiel '+(index+1)}>{playedIcon}#{index+1}</span> : <div className="match-meta">
    <span>{label}{group && <b className="match-group"> · {group}</b>}</span><span className={'format ' + type}>{icon}{modeName(m)}</span>
    {turn ? null : m.score ? <span className="scored">{playedIcon}{editable ? 'Bearbeiten' : 'Gespielt'}</span> :
      state==='removed' ? <span className="game-state removed">Ergebnis entfernt</span> :
      state==='cancelled' ? <span className="game-state cancelled"><CircleX size={14}/>Abgesagt</span> :
      <span className={'pending'+(live?' in-progress':'')}><i/>{live ? 'Live' : state === 'postponed' ? 'Verschoben' : state === 'skipped' ? 'Übersprungen' : 'Offen'}</span>}
    {reaction}
    <DeleteGameButton t={t} match={m}/>
  </div>
  const body = turn ? <div className="turn-sides">
    <ScoreSide ids={m.a} opponents={m.b}/>
    <EncounterStack match={m}>
      <span className={live?'live-digits':''}>{live?live.score.join(' : '):'VS'}</span>
    </EncounterStack>
    <ScoreSide ids={m.b} opponents={m.a}/>
  </div> : <div className="match-sides">
    <Team ids={m.a} compact/>
    <EncounterStack match={m}>
      <span className={'score'+(live?' live-digits':'')}>
        <b className={m.score?.[0] === 5 ? 'won' : ''}>{live?.score[0] ?? m.score?.[0] ?? '–'}</b>
        <span>:</span>
        <b className={m.score?.[1] === 5 ? 'won' : ''}>{live?.score[1] ?? m.score?.[1] ?? '–'}</b>
      </span>
    </EncounterStack>
    <Team ids={m.b} compact/>
  </div>
  const classes = ['panel match-card',outstanding(m) ? 'open-match' : m.skipped ? 'closed-match' : 'played-match']
  if (session.canAdmin && !ownOpenGame(m,session)) classes.push('admin-score')
  if (turn) classes.push('my-turn')
  return <article className={classes.join(' ')}>
    {turn && session.playerId && <div className="turn-calls" aria-live="polite">
      <TurnCall key={session.playerId} playerId={session.playerId} t={t} match={m} inline/>
    </div>}
    {tag}{body}{compact && reaction}
    {editable && <button className="score-access" aria-label={label + (m.score ? ' – Ergebnis bearbeiten' : ' – Ergebnis eintragen')} onClick={edit}>
      {!m.score && <span className="enter-score"><Pencil size={16}/> {live?'Live zählen':'Ergebnis eintragen'}</span>}
    </button>}
  </article>
}

// Keep the schedule and its original game numbers intact. For participants
// show playable pairings first and group completed results at the end.
export function MatchList({t,round,matches,turn}:{
  t:Tournament,round:Round,matches:Match[],turn?:Match
}) {
  const {session} = useApp()
  const [collapsed,setCollapsed] = useState(false)
  const layout = useLayout()
  if (layout!=='standard') return <FixtureList {...{t,round,matches,turn,layout}}/>
  const personal = !t.finished && !!session.playerId && t.players.includes(session.playerId)
  const numbers = new Map(round.matches.map((m,i)=>[m.id,i]))
  const card = (m:Match) => <MatchCard key={m.id} t={t} match={m} index={numbers.get(m.id)!}
    turn={m===turn} compact={personal && !!m.score}/>
  if (!personal) return <div className="match-list">{matches.map(card)}</div>
  const current = turn && matches.includes(turn) ? turn : undefined
  const upcoming:Match[] = [], played:Match[] = [], other:Match[] = []
  for (const match of matches) {
    if (match===current) continue
    if (match.score) played.push(match)
    else if (status(t,match)==='pending') upcoming.push(match)
    else other.push(match)
  }
  return <div className="match-list player-matches">
    {current && card(current)}
    {turn && !current && session.playerId && <div className="turn-calls" aria-live="polite">
      <TurnCall key={session.playerId+'/'+turn.id} playerId={session.playerId} t={t} match={turn}/>
    </div>}
    {current && upcoming.length>0 && <h3>Als Nächstes</h3>}
    {upcoming.map(card)}
    {other.map(card)}
    {played.length>0 && <section className="played-section">
      <button className="played-toggle" aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>
        Gespielt <span>· {played.length}</span><ChevronDown size={16}/>
      </button>
      {!collapsed && <div className="match-list">{played.map(card)}</div>}
    </section>}
  </div>
}

export function cancellationText(count:number) {
  return (count===1 ? 'Ein ausstehendes Spiel wird' : count + ' ausstehende Spiele werden') + ' dauerhaft abgesagt. Verschobene Spiele zählen mit.'
}

export function EndRound({t,round}:{t:Tournament,round?:Round}) {
  const {action,data} = useApp()
  const number = round ? t.rounds.indexOf(round)+1 : t.rounds.length+1
  const count = round ? round.matches.filter(outstanding).length + extraGameCount(t,round) : 0
  return <Confirm title={'Runde '+number+' beenden?'}
    text={(count ? cancellationText(count)+' ' : '') + 'Bisherige Ergebnisse bleiben erhalten.'}
    label="Runde beenden" danger={count>0}
    action={()=>action('round',{tournamentId:t.id,roundId:round?.id,action:'end',version:data.version},'Runde '+number+' beendet')}/>
}

export function RoundList({t,turn}: {t:Tournament,turn?:Match}) {
  const {show, players, session, busy} = useApp()
  const [selected, setSelected] = useState<string>('')
  const [pendingRound, setPendingRound] = useState('')
  const found = t.rounds.findIndex(r => r.id === selected)
  const index = found < 0 ? t.rounds.length - 1 : found
  const round = t.rounds[index]
  const remaining = round?.matches.filter(m=>status(t,m)==='pending').length ?? 0
  const skipped = round?.matches.filter(m=>m.skipped && !m.cancelled && !m.scoreRemoved).length ?? 0
  const removed = round?.matches.filter(m=>m.scoreRemoved).length ?? 0
  const cancelled = round?.matches.filter(m=>m.cancelled).length ?? 0
  const canEdit = session.admin && !t.finished && remaining > 0 && !(round?.rolling && round.matches.length > 100)
  const pendingOnly = remaining > 0 && round?.id === pendingRound
  const appearances = round ? [...round.matches,...(t.extraGames??[]).filter(m=>m.roundId===round.id && !m.skipped)] : []
  const idle = round ? t.players.filter(id => !appearances.some(m => m.a.includes(id) || m.b.includes(id))) : []
  const selectRound = (i:number) => setSelected(i === t.rounds.length - 1 ? '' : t.rounds[i].id)
  const ready = t.players.filter(id=>!t.paused?.includes(id)).length >= 2
  const drawButton = session.admin && ready && !t.finished && <button className="btn primary draw-btn" onClick={() => show(<DrawEditor t={t} onDone={() => setSelected('')}/>)}><Shuffle size={17}/>{round ? 'Neue Runde' : 'Runde auslosen'}</button>
  if (!round && t.finished) return null
  if (!round) return <section className="panel"><Empty title="Bereit für die erste Runde" text={ready ? (session.admin ? 'Lose die ersten Partien aus und passe die Besetzung bei Bedarf an.' : 'Die Turnierleitung lost die erste Runde aus.') : 'Zum Spielen müssen mindestens zwei Spieler aktiv sein.'}>{drawButton}</Empty></section>
  return <section className="rounds">
    <div className={round.sequential && !round.ended && !skipped && !cancelled && !removed && t.kind !== 'league' ? 'round-toolbar' : undefined}>
      <div className="section-head rolling-head">
        <div className="round-nav">
          <h2 className="round-name">Runde {index+1}<ChevronDown size={18}/>
            <select aria-label="Runde auswählen" value={index} onChange={e => selectRound(Number(e.target.value))}>
              {t.rounds.map((r,i) => <option key={r.id} value={i}>Runde {i+1}{r.ended ? ' · beendet' : r.matches.some(outstanding) ? ' · offen' : ''}</option>)}
            </select>
          </h2>
          <div className="arrow-group">
            <button aria-label="Vorherige Runde" onClick={() => selectRound(index-1)} disabled={index === 0}><ChevronLeft size={17}/></button>
            <button aria-label="Nächste Runde" onClick={() => selectRound(index+1)} disabled={index === t.rounds.length - 1}><ChevronRight size={17}/></button>
          </div>
        </div>
        {session.admin && !t.finished && <div className="rolling-actions manual-actions">
          {!round.ended && (round.matches.some(outstanding) || extraGameCount(t,round)>0) && <button className="btn draw-btn outline" disabled={busy} onClick={()=>show(<EndRound t={t} round={round}/>)}><Square size={14}/>Runde beenden</button>}
          {drawButton}
        </div>}
      </div>
      {t.kind === 'league' && <p className="round-date">{prettyDate(round.date)}</p>}
      {(round.sequential || round.ended) && <div className="batch-progress">
        <span>{round.ended && 'Beendet · '}{round.matches.filter(m=>m.score).length}{!skipped && !cancelled && !removed && ' von ' + round.matches.length} gespielt{cancelled>0 && ' · ' + cancelled + ' abgesagt'}{skipped>0 && ' · ' + skipped + ' übersprungen'}{removed>0 && ' · ' + removed + ' ohne Ergebnis'}</span>
        {remaining > 0 && <button className="text-button" aria-pressed={pendingOnly} onClick={()=>setPendingRound(pendingOnly ? '' : round.id)}>
          {pendingOnly ? 'Alle anzeigen' : 'Nur offene (' + remaining + ')'}
        </button>}
      </div>}
    </div>
    <MatchList key={round.id} t={t} round={round} turn={turn}
      matches={pendingOnly ? round.matches.filter(m=>status(t,m)==='pending') : round.matches}/>
    {idle.length > 0 && <p className="hint small">Ohne Einsatz in dieser Runde · {idle.map(id => players.get(id)!.name).join(', ')}</p>}
    {canEdit && <button className="text-button round-edit" onClick={() => show(<DrawEditor t={t} current={round}/>)}><SlidersHorizontal size={16}/>Paarungen bearbeiten</button>}
    {t.rounds.map((r,i) => r !== round && r.matches.some(m => status(t,m) === 'pending') && <button key={r.id} className="text-button" onClick={() => selectRound(i)}>Offene Spiele in Runde {i+1}<ChevronRight size={16}/></button>)}
  </section>
}

interface DrawProps {
  t:Tournament
  current?:Round
  newPlayers?:Player[]
  back?:()=>void
  onDone?:()=>void
}
export function DrawEditor({t, current, newPlayers = [], back, onDone}: DrawProps) {
  const {data, busy, save, show} = useApp()
  const history = useMemo(()=>current ? t.rounds : roundsBeforeStart(t.rounds),[current,t.rounds])
  const previous = t.rounds.at(-1)
  const closing = !current && previous && previous.matches.filter(outstanding).length + extraGameCount(t,previous)
  const [date, setDate] = useState(current?.date ?? (t.kind === 'day' || !t.rounds.length ? t.date : [today(),t.rounds.at(-1)!.date].sort().at(-1)!))
  const locked = current?.matches.filter(m => status(t,m) !== 'pending') || []
  const lockedIds = locked.flatMap(m => [...m.a, ...m.b])
  const lockedPlayers = new Set(lockedIds)
  const countRequired = lockedPlayers.size < lockedIds.length
  const countInput = useRef<HTMLInputElement>(null)
  const [quantity, setQuantity] = useState(current?.sequential || current?.rolling ? String(current.matches.length) : '')
  const sequential = quantity !== ''
  const active = t.players.filter(id => !t.paused?.includes(id))
  const free = active.filter(id => !lockedPlayers.has(id))
  const available = sequential || countRequired ? active : free
  const minGames = Math.max(1, locked.length)
  const validCount = (value:string) => value === '' ? !countRequired :
    Number.isInteger(Number(value)) && Number(value) >= minGames && Number(value) <= 100
  const initial = current?.format ?? t.queue?.format ?? 'auto'
  const [mode,setMode] = useState<DrawMode>(minimum[initial] <= available.length ? initial : 'auto')
  const [strategy,setStrategy] = useState(current?.strategy ?? t.queue?.strategy ?? 'balanced')
  function draw(format:DrawMode, method = strategy, value = quantity) {
    const players = value ? active : free
    const count = value ? Number(value) - locked.length : undefined
    const rounds = history.map(r=>r.id===current?.id ? {...r,matches:locked} : r)
    const next = count === 0 ? [] : scheduleRound({...t, players, rounds},format,method,count)
    if (!current) return next
    // Keep completed, skipped and postponed games in their previous slots where possible.
    const result: Match[] = []
    let i = 0
    for (const match of current.matches) {
      if (locked.includes(match)) result.push(match)
      else if (i < next.length) result.push(next[i++])
    }
    return result.concat(next.slice(i))
  }
  const [matches, setMatches] = useState<Match[]>(() => current?.matches || draw(mode))
  const number = current ? t.rounds.indexOf(current)+1 : t.rounds.length+1
  const pool = new Map([...data.players,...newPlayers].map(p => [p.id,p]))
  const used = new Set(matches.flatMap(m => [...m.a,...m.b]).filter(Boolean))
  const idle = available.filter(id => !used.has(id))
  const countError = countRequired && !sequential ? 'Einige Spieler sind schon mehrfach eingeplant. Gib die Gesamtzahl der Spiele ein.' :
    !validCount(quantity) ? 'Gib eine ganze Zahl von ' + minGames + ' bis 100 ein.' :
    sequential && matches.length !== Number(quantity) ? 'Zu wenige aktive Spieler für diese Spielform.' : null
  const error = countError || validateRound(matches,t.players,sequential)
  function updateCount(value:string) {
    setQuantity(value)
    if (!validCount(value)) return
    const format = minimum[mode] <= (value ? active : free).length ? mode : 'auto'
    setMode(format)
    setMatches(draw(format, strategy, value))
  }
  function adjust(next:Match[]) {
    setMatches(next)
    if (sequential) setQuantity(next.length ? String(next.length) : '')
  }
  function change(m:Match, team:'a'|'b', slot:number, value:string) {
    const other = m[team][slot] || ''
    const assigned = m[team].slice()
    if (!value && slot === 1) assigned.pop()
    else assigned[slot] = value
    const swap = (id:string) => value && id === value ? other : id
    setMatches(matches.map(item => locked.includes(item) || (sequential && m !== item) ? item : ({
      ...item, a: m === item && team === 'a' ? assigned.map((id,i) => i === slot ? id : swap(id)) : item.a.map(swap),
      b: m === item && team === 'b' ? assigned.map((id,i) => i === slot ? id : swap(id)) : item.b.map(swap)
    })))
  }
  async function submit() {
    if (error || busy) return
    const round:Round = {...current, id:current?.id ?? uid(), date, matches, format:mode, strategy, sequential:sequential || current?.rolling || undefined}
    const rounds = current ? t.rounds.map(r => r.id === current.id ? round : r) : [...history, round]
    const updated = {...t, rounds}
    const patch = back ? {players:[...data.players,...newPlayers],tournaments:[updated,...data.tournaments]} : replace(data,updated)
    if (await save(patch, back ? 'Turnier gestartet' : current ? 'Paarungen gespeichert' : 'Runde ausgelost', back ? linkTo(t) : undefined)) onDone?.()
  }
  return <Dialog title={current ? 'Paarungen bearbeiten' : 'Runde ' + number + ' auslosen'} wide>
    <div className="draw-editor">
      {!!closing && <p className="hint round-warning">Mit dem Start endet Runde {t.rounds.length}. {cancellationText(closing)}</p>}
      <div className="draw-quantity">
        <div className="quantity-head">
          <label htmlFor="draw-count">Spiele pro Runde</label>
          <output htmlFor="draw-count" className="draw-total" aria-live="polite">
            {!countError && (matches.length === 1 ? '1 Spiel' : matches.length + ' Spiele')}
          </output>
        </div>
        <div className="quantity-controls" role="group" aria-label="Anzahl wählen">
          <input id="draw-count" ref={countInput} type="number" min={minGames} max={100} step={1} inputMode="numeric"
            placeholder={minGames + '–100'} value={quantity} required={countRequired}
            aria-invalid={!!countError} aria-describedby={countError ? 'draw-count-error' : 'draw-count-hint'}
            onChange={e=>updateCount(e.target.value)}/>
          {['', '5', '10', '20'].map(value => <button key={value} type="button" disabled={!validCount(value)}
            aria-pressed={quantity === value} onClick={() => { if (quantity !== value || !matches.length) updateCount(value) }}>
            {value || 'Auto'}
          </button>)}
        </div>
        {countError ? <p id="draw-count-error" className="alert" role="alert">{countError}</p> :
          <p id="draw-count-hint" className="hint small">
            {sequential
              ? 'Die Spiele laufen nacheinander. Spieler können mehrfach antreten.'
              : 'Auto plant höchstens ein Spiel pro Person. Für mehrere Einsätze gib die Gesamtzahl ein.'}
            {locked.length > 0 && (locked.length === 1
              ? ' Ein Spiel steht bereits fest und zählt mit.'
              : ' ' + locked.length + ' Spiele stehen bereits fest und zählen mit.')}
          </p>}
      </div>
      <div className="plan-options">
        <label className="field">Strategie
          <Select label="Strategie" value={strategy} disabled={!validCount(quantity)} onChange={s=>{setStrategy(s as typeof strategy);setMatches(draw(mode,s as typeof strategy))}}>
            {Object.entries(strategies).map(([v,n])=><option key={v} value={v}>{n}</option>)}
          </Select>
        </label>
        <label className="field">Spielform
          <Select label="Spielform" value={mode} disabled={!validCount(quantity)} onChange={value => {
            setMode(value as DrawMode)
            setMatches(draw(value as DrawMode))
          }}>{(Object.keys(formats) as DrawMode[]).map(key => <option key={key} value={key} disabled={available.length < minimum[key]}>{formats[key]}</option>)}</Select>
        </label>
      </div>
      {t.kind === 'league' && <label className="field">Spieldatum<input type="date" min={t.date} max="9999-12-31" value={date} onChange={e => setDate(e.target.value)}/></label>}
      <div className="draw-preview">
        <h3>Vorschau <span>· {used.size} Spieler</span></h3>
        <button className="text-button" disabled={!validCount(quantity)} onClick={() => setMatches(draw(mode))}>
          <RotateCw size={15}/>Neu auslosen
        </button>
      </div>
      <div className="draw-list">
        {matches.map((m,i) => <div className="pair" key={m.id}>
          <div className="pair-head">Spiel {i+1} · {modeName(m)}
            {status(t,m)==='pending' && <EncounterHint match={m} tournamentId={t.id}/>}
            {status(t,m) !== 'pending' ? <strong>{m.score ? m.score.join(' : ') + ' · Gespielt' : m.scoreRemoved ? 'Ergebnis entfernt' : m.cancelled ? 'Abgesagt' : m.skipped ? 'Übersprungen' : 'Verschoben'}</strong> :
              <button type="button" className="icon-btn" aria-label={'Spiel ' + (i+1) + ' entfernen'} onClick={() => adjust(matches.filter(x => x !== m))}><Trash2 size={15}/></button>}
          </div>
          <div className="pair-sides">{(['a','b'] as const).map(side => <div key={side}>
            {[0,1].map(n => status(t,m) !== 'pending' ? (m[side][n] && <Person key={n} id={m[side][n]} size={26}/>) :
              n === 1 && !m[side][n] && available.length <= m.a.length + m.b.length ? null :
              <Select key={n} value={m[side][n] || ''} label={'Spiel ' + (i+1) + ', Seite ' + side + ', Spieler ' + (n+1)} onChange={s => change(m,side,n,s)}>
                <option value="" disabled={!n}>{n ? '+ Partner' : 'Spieler wählen'}</option>
                {available.map(id => <option key={id} value={id}>{pool.get(id)!.name}</option>)}
              </Select>)}
          </div>)}</div>
        </div>)}
      </div>
      {idle.length > 0 && <p className="hint small">Pause · {idle.map(id => pool.get(id)!.name).join(', ')}</p>}
      {idle.length >= 2 && (!sequential || matches.length < 100) && <button className="text-button" onClick={() => adjust([...matches,{id:uid(),a:[idle[0]],b:[idle[1]],score:null}])}><Plus size={16}/>Spiel hinzufügen</button>}
      {current && !locked.length && <button className="text-button delete" onClick={() => show(
        <Confirm title="Runde verwerfen?" text="Die gesamte ungespielte Runde wird aus dem Spielplan entfernt." label="Runde verwerfen" danger
          action={() => save(replace(data,{...t,rounds:t.rounds.filter(r => r.id !== current.id)}),'Runde entfernt')}/>
      )}><Trash2 size={16}/>Runde verwerfen</button>}
      {error && !countError && <p className="alert">{error}</p>}
      <Actions back={back} label={back ? 'Zurück' : 'Abbrechen'}>
        {matches.length > 3 && <button className="draw-top" type="button" aria-label="Zur Anzahl der Spiele"
          onClick={() => countInput.current?.focus()}>
          <ArrowUp size={16}/><span>Anzahl ändern</span>
        </button>}
        <button className="btn primary" disabled={!!error || busy || date.length !== 10 || date < t.date} onClick={submit}>{back ? 'Turnier starten' : current ? 'Speichern' : 'Runde starten'}</button>
      </Actions>
    </div>
  </Dialog>
}
