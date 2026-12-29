import { useState } from 'react'
import { CalendarDays, ChartNoAxesColumn, Check, ChevronDown, ChevronRight, Ellipsis, Flag, Images, Info, ListOrdered, ListPlus, LockKeyhole, Mic, MonitorPlay, Pause, Play, Plus, RotateCcw, SlidersHorizontal, Swords, Trash2, Trophy, UserPlus, Users, Video } from 'lucide-react'
import { ClassicPlan } from './ClassicPlan'
import { Challenges } from './Challenges'
import { GroupTables } from './ClassicTables'
import { classicWinner, stageName } from './classic'
import { Gallery } from './Gallery.tsx'
import { Reaction } from './ReactionsPanel'
import { Enrollment, RemoveDemo } from './players'
import { EnlargedTable, LiveTable } from './rankings'
import { currentTurn, TurnCalls } from './notifications'
import { cancellationText, MatchCard, RoundList } from './rounds'
import { ExtraGameDialog } from './ExtraGameDialog'
import { PrintButton } from './PrintButton'
import { Actions, Confirm, Dialog, Empty, Person, games, kindName, linkTo, prettyDate, replace, useApp } from './ui'
import { demoId } from './seed'
import { canInsertGame, displayName, isOpen } from './policy'
import { canAssist } from './permissions'
import { TournamentScoringEditor } from './Scoring'
import { TournamentEditor } from './planning'
import { StatsUnavailable, TournamentDetails, TournamentSummary, useTournamentStats } from './TournamentSummary'
import { AllGames, Queue } from './matches'
import { closedRound, outstanding, queued, status, stoppedQueue } from './schedule'
import { Access, PauseButton } from './account'
import { Camera } from './Camera.tsx'
import { SpectatorBoard } from './SpectatorBoard'
import type { Match, Tournament } from './types'
import './extraList.css'

function Roster({t}:{t:Tournament}) {
  const {data,save,show,busy} = useApp()
  const [paused,setPaused] = useState(t.paused || [])
  const [roster,setRoster] = useState(t.players)
  const occupied = new Set(games(t).flatMap(m=>[...m.a,...m.b]))
  const submit = () => save(replace(data,{...t,players:roster,paused:paused.filter(id=>roster.includes(id))}),'Teilnahme aktualisiert')
  return <Dialog title="Teilnahme verwalten" hint={t.classic ? "Pausen verschieben offene Spiele. Nach der Auslosung bleibt die Besetzung fest." : "Bei einer Pause setzt die Auslosung aus. Wer bereits im Spielplan steht, bleibt für den Verlauf im Turnier."} wide>
    <div className="roster-list">
      {t.players.map(id=><div key={id} className="claim-row">
        <div><Person id={id}/>{roster.includes(id) && paused.includes(id) && <small>Pausiert</small>}</div>
        {roster.includes(id) && <button className={paused.includes(id)?'btn primary':'btn outline'} onClick={()=>setPaused(paused.includes(id)?paused.filter(p=>p!==id):[...paused,id])}>
          {paused.includes(id)?'Aktivieren':'Pausieren'}
        </button>}
        {!occupied.has(id) && <button className="text-button delete" onClick={()=>setRoster(roster.includes(id)?roster.filter(p=>p!==id):[...roster,id])}>{roster.includes(id)?'Entfernen':'Zurück'}</button>}
      </div>)}
    </div>
    {!t.players.length && <p className="hint">Noch keine Teilnehmer.</p>}
    <Actions><button disabled={busy} className="btn primary" onClick={()=>{
      if (t.queue?.pause==='skip' && paused.some(id=>!t.paused?.includes(id))) show(<Confirm title="Pausen speichern?" text="Die offenen Spiele der pausierten Spieler werden dauerhaft übersprungen." label="Speichern" action={submit}/>)
      else submit()
    }}>Speichern</button></Actions>
  </Dialog>
}

function TournamentOptions({t}: {t:Tournament}) {
  const {data,save,show,action} = useApp()
  const matches = games(t)
  const pending = matches.filter(outstanding).length
  function removeTournament() {
    const played = matches.filter(m => m.score).length
    const count = matches.length === 1 ? '1 Spiel' : matches.length+' Spiele'
    const results = played === 1 ? '1 Ergebnis' : played+' Ergebnisse'
    show(<Confirm title="Turnier löschen?" label="Löschen" danger
      text={'„'+t.name+'“ wird dauerhaft gelöscht. Das betrifft '+count+' ('+results+'), die Warteschlange, Galerie, Gästebuch und Reaktionen. '+
        'Alle Ranglisten werden ohne dieses Turnier neu berechnet. Die Spielerprofile bleiben erhalten.'}
      action={()=>action('tournament/delete',{tournamentId:t.id,version:data.version},'Turnier gelöscht · Ranglisten aktualisiert','#turniere')}/>)
  }
  function undoPhase() {
    const rounds = t.rounds.slice(0,-1)
    const classic = rounds.length ? t.classic : {...t.classic!,groups:undefined}
    show(<Confirm title={stageName(t,rounds.length)+' zurücknehmen?'} label="Zurücknehmen" danger
      text={rounds.length ? 'Alle offenen Partien dieser Phase werden entfernt. Du kannst die vorige Phase wieder bearbeiten.' : 'Die Gruppen und ihre offenen Spiele werden entfernt. Du kannst neue Spieler aufnehmen und erneut auslosen.'}
      action={()=>save(replace(data,{...t,rounds,classic}),'Phase zurückgenommen')}/>)
  }
  function changeStatus() {
    const rounds = t.finished || t.classic ? t.rounds : t.rounds.map(r=>closedRound(r,'tournament'))
    const queue = t.queue && stoppedQueue(t.queue)
    show(<Confirm title={t.finished ? 'Turnier fortsetzen?' : 'Turnier beenden?'}
      text={t.finished ? (t.classic ? 'Du kannst das Finalergebnis wieder bearbeiten.' : 'Du kannst wieder Ergebnisse ändern und neue Spiele planen.') : pending ?
        cancellationText(pending) + ' Die Automatik stoppt.' :
        'Die Tabelle bleibt erhalten. Du kannst das Turnier bei Bedarf wieder öffnen.'}
      label={t.finished ? 'Fortsetzen' : 'Beenden'} action={() => save(replace(data,{...t,queue,rounds,finished:!t.finished}), t.finished ? 'Turnier fortgesetzt' : 'Turnier beendet')}/>)
  }
  return <Dialog title="Turnieroptionen" hint={t.name}>
    <div className="options">
      <button onClick={() => show(<TournamentEditor t={t}/>)}><SlidersHorizontal/>Turnier & Spielplanung</button>
      <button onClick={() => show(<TournamentScoringEditor t={t}/>)}><ChartNoAxesColumn/>Turnierwertung</button>
      <PrintButton job={{kind:'tournament',t}} className="print-sheet"/>
      {!t.finished && <button onClick={()=>show(<ExtraGameDialog t={t}/>)}><ListPlus/>Spiel einschieben</button>}
      {!t.finished && !t.classic?.groups && <>
        <button onClick={() => save(replace(data,{...t, registration:!isOpen(t)}),isOpen(t)?'Anmeldung geschlossen':'Anmeldung geöffnet')}><Users/>{isOpen(t) ? 'Anmeldung schließen' : 'Anmeldung öffnen'}</button>
        <button onClick={() => show(<Enrollment t={t}/>)}><UserPlus/>Spieler hinzufügen</button>
      </>}
      {!t.finished && <button onClick={() => show(<Roster t={t}/>)}><Pause/>Teilnahme verwalten</button>}
      {t.classic?.groups && !t.finished && t.rounds.at(-1)?.matches.every(m=>!m.score) &&
        <button onClick={undoPhase}><RotateCcw/>{stageName(t,t.rounds.length-1)} zurücknehmen</button>}
      <button disabled={!matches.length || !!t.classic && !classicWinner(t)} onClick={changeStatus}>{t.finished ? <RotateCcw/> : <Flag/>}{t.finished ? 'Turnier fortsetzen' : 'Turnier beenden'}</button>
      {t.id === demoId ? <button className="delete" onClick={() => show(<RemoveDemo/>)}><Trash2/>Beispieldaten entfernen</button> :
        <button className="delete" onClick={removeTournament}><Trash2/>Turnier löschen</button>}
    </div>
  </Dialog>
}

function TournamentOptionsButton({t, inList = false, compact = false}:{t:Tournament, inList?:boolean, compact?:boolean}) {
  const {show, busy} = useApp()
  return <button type="button" className="icon-btn outline cup-options" title="Turnieroptionen"
    aria-label={inList ? 'Turnieroptionen für ' + t.name : 'Turnieroptionen'} aria-haspopup="dialog"
    disabled={busy} onClick={() => show(<TournamentOptions t={t}/>)}>
    {compact ? <SlidersHorizontal size={18}/> : <Ellipsis size={21}/>}
  </button>
}

function TournamentPicker({selected}: {selected:Tournament}) {
  const {data, show, close,session} = useApp()
  return <Dialog title="Turnier wechseln">
    <div className="options">
      {data.tournaments.map(t => <a key={t.id} href={linkTo(t)} onClick={close}>
        <Trophy/><span>{t.name}<small>{prettyDate(t.date)} · {t.finished ? 'Beendet' : 'Laufend'}</small></span>{t === selected && <Check/>}
      </a>)}
      {session.admin && <button onClick={() => show(<Enrollment/>)}><Plus/>Neues Turnier</button>}
    </div>
  </Dialog>
}

// Phones open tournament information from the name or from the list.
function MobileDetails({t}:{t:Tournament}) {
  const {show} = useApp()
  return <TournamentDetails t={t} onSwitch={()=>show(<TournamentPicker selected={t}/>)}/>
}

export function TournamentBar({t,compact=false}: {t:Tournament,compact?:boolean}) {
  const {show} = useApp()
  const count = games(t).filter(m => m.score).length
  const state = <span className={'cup-state' + (t.finished ? ' finished' : '')}>{t.finished?'Beendet':t.rounds.length || t.extraGames?.length?'Live':'Geplant'}</span>
  return <section className="cup-head">
    <h1 aria-label={t.name}><button onClick={()=>show(compact ? <MobileDetails t={t}/> : <TournamentPicker selected={t}/>)}
      title={compact ? 'Turnierdetails' : 'Turnier wechseln'} aria-label={compact ? 'Turnierdetails' : undefined} aria-haspopup="dialog">
      <span>{t.name}</span><ChevronDown size={16}/>
    </button></h1>
    {compact ? <div className="cup-meta">
      {state}<span>{t.players.length} Spieler · {count} {count === 1 ? 'Spiel' : 'Spiele'}</span>
    </div> : <>
      {state}
      <div className="cup-photo"><img src={t.image || '/kicker.webp'} alt=""/></div>
      <div className="cup-facts">
        <span><CalendarDays/>{prettyDate(t.date)}</span>
        <span><Users/>{t.players.length} Spieler</span>
        <span><Swords/>{count} {count === 1 ? 'Spiel' : 'Spiele'}</span>
      </div>
      <Reaction kind="tournament" id={t.id} label={'Turnier '+t.name}/>
      <button className="cup-screen" aria-label="Dashboard" title="Dashboard" onClick={()=>{location.hash='dashboard/'+t.id}}>
        <MonitorPlay size={18}/><span>Dashboard</span>
      </button>
      <button className="cup-info" aria-label="Turnierdetails" title="Turnierdetails" aria-haspopup="dialog" onClick={()=>show(<TournamentDetails t={t}/>)}>
        <Info size={18}/>
      </button>
    </>}
  </section>
}

export function TournamentControls({t,compact=false}:{t:Tournament,compact?:boolean}) {
  const {session,busy,show,action} = useApp()
  const member = session.playerId && t.players.includes(session.playerId)
  const register = () => session.playerId ? action('player/join',{tournamentId:t.id},'Du nimmst jetzt teil') : show(<Access t={t}/>)
  return <div className="board-actions">
    {(!session.admin || session.playerId) && !t.finished && (member ? !compact && <PauseButton t={t}/>
      : isOpen(t) ? <button className="btn primary" disabled={busy} onClick={register}><UserPlus size={17}/>{session.pending ? 'Anfrage prüfen' : 'Mitspielen'}</button> :
        !compact && !session.admin && <span className="reg-state" title="Anmeldung geschlossen"><LockKeyhole size={14}/>Anmeldung<span> geschlossen</span></span>)}
    {session.admin && <>
      {!compact && !t.finished && !session.playerId && <span className="reg-state">{isOpen(t)?'Anmeldung offen':'Anmeldung geschlossen'}</span>}
      {!compact && !t.finished && !t.classic?.groups && <button className="btn outline add-member" onClick={()=>show(<Enrollment t={t}/>)}><UserPlus size={16}/>Spieler hinzufügen</button>}
      <TournamentOptionsButton t={t} compact={compact}/>
    </>}
  </div>
}

function PlanActions({t}:{t:Tournament}) {
  const {session,busy,show,action,players} = useApp()
  if (t.finished) return null
  const insert = canInsertGame(t,session)
  const paused = canAssist(session,t,'resumePlayers') ? t.paused ?? [] : []
  if (!insert && !paused.length) return null
  const resume = paused.map(id=>{
    const name = displayName(players.get(id)!)
    return <button key={id} className="resume-player" disabled={busy} aria-label={name+' wieder aktivieren'}
      onClick={()=>action('player/resume',{tournamentId:t.id,playerId:id},name+' spielt wieder mit')}>
      <Person id={id} size={26}/><Play size={14}/>Aktivieren
    </button>
  })
  return <div className="plan-actions">
    {insert && <button className="btn primary insert-match" aria-haspopup="dialog" disabled={busy} onClick={()=>show(<ExtraGameDialog t={t}/>)}>
      <ListPlus size={20}/>Spiel einschieben
    </button>}
    {paused.length>2 ? <details className="resume-group">
      <summary>{paused.length} Spieler pausieren</summary>
      <div className="resume-list">{resume}</div>
    </details> : paused.length>0 && <div className="resume-list">
      <span><Pause size={14}/>Pausiert</span>{resume}
    </div>}
  </div>
}

function ExtraGames({t,turn}:{t:Tournament,turn?:Match}) {
  const extras = t.extraGames
  if (t.finished || !extras?.some(outstanding)) return null
  const queue = queued(t)
  const pending = queue.filter(m=>m.extra)
  const postponed = extras.filter(m=>status(t,m)==='postponed')
  if (!pending.length && !postponed.length) return null
  const numbers = new Map(extras.map((m,i)=>[m.id,i]))
  const now = !!queue[0]?.extra
  const title = !pending.length ? 'Verschoben' : now ? 'Jetzt am Tisch' : 'Nach dem laufenden Spiel'
  const card = (m:Match)=><MatchCard key={m.id} t={t} match={m} index={numbers.get(m.id)!} turn={m===turn}/>
  return <section className="extra-list" aria-label="Zusatzspiele">
    <h2><ListPlus size={20}/>{title}</h2>
    <div className="match-list">
      {now && card(pending[0])}
      {now && pending.length>1 && <h3>Danach</h3>}
      {pending.slice(now?1:0).map(card)}
      {!!pending.length && !!postponed.length && <h3>Verschoben</h3>}
      {postponed.map(card)}
    </div>
  </section>
}

export function Dashboard({t,onScreen,offline,compact}: {t:Tournament,onScreen:boolean,offline:boolean,compact:boolean}) {
  const {show,session} = useApp()
  const [view,setView] = useState<'plan'|'all'|'camera'|'gallery'>('plan')
  const [micLive,setMicLive] = useState(false)
  const tab = view==='camera' && t.finished ? 'plan' : view
  const setTab = (next:typeof view) => {
    setView(next)
    window.scrollTo(0,0)
  }
  const caller = !onScreen && !offline && session.playerId
  // Put the current call directly on the free-play match. Keep other
  // tournament calls above the bar, including while viewing the gallery.
  const next = caller && tab==='plan' ? currentTurn(t,caller) : undefined
  const turn = t.classic || next?.extra ? undefined : next
  const planStart = !onScreen && tab==='plan' && <><PlanActions t={t}/><ExtraGames t={t} turn={next}/></>
  return <>
    {caller && <TurnCalls playerId={caller} except={turn || next?.extra ? t.id : undefined}/>}
    {onScreen ? <SpectatorBoard t={t} offline={offline}/> : !compact && <TournamentBar t={t}/>}
    <div className="board-tools" hidden={onScreen}>
      <div className="board-tabs" role="group" aria-label="Turnieransichten">
        <button aria-pressed={tab==='plan'} onClick={()=>setTab('plan')}><Swords/>Spielplan</button>
        {!t.classic && <button className="table-tab" aria-haspopup="dialog" onClick={()=>show(<EnlargedTable id={t.id}/>)}><ChartNoAxesColumn/>Tabelle</button>}
        <button className="all-tab" aria-label="Alle Spiele" title="Alle Spiele" aria-pressed={tab==='all'} onClick={()=>setTab('all')}><ListOrdered/><span>Alle Spiele</span></button>
        {!t.finished && <button className="camera-tab" aria-pressed={tab==='camera'} aria-label="Tischkamera" title={micLive?'Tischkamera · Mikrofon live':'Tischkamera'} onClick={()=>setTab('camera')}>{micLive ? <Mic className="mic-live" aria-label="Mikrofon live"/> : <Video/>}<span className="camera-full">Tischkamera</span><span className="camera-short">Kamera</span></button>}
        <button className="gallery-tab" aria-pressed={tab==='gallery'} aria-label="Galerie" title="Galerie" onClick={()=>setTab('gallery')}><Images/><span>Galerie</span></button>
      </div>
      {!compact && <TournamentControls t={t}/>}
    </div>
    {!onScreen && tab==='all' && <AllGames t={t}/>}
    <Gallery key={session.playerId || (session.admin ? 'admin' : 'guest')} t={t} active={!onScreen && tab==='gallery'}/>
    {!onScreen && t.classic && tab==='plan' && <>{planStart}<ClassicPlan key={t.id+'-'+t.rounds.length} t={t}/></>}
    <div className="dashboard" hidden={onScreen || tab==='all' || tab==='gallery' || (!!t.classic && tab!=='camera')}>
      <div hidden={tab==='camera'}>
        {!t.classic && planStart}
        {!onScreen && !t.classic && (t.queue?.challenge && !t.finished ? <Challenges t={t} turn={turn}/> :
          t.queue?.mode === 'rolling' && !t.finished ? <Queue t={t} turn={turn}/> : <RoundList key={t.id} t={t} turn={turn}/>)}
      </div>
      {/* Keep the same publisher mounted when a browser camera is live on this device. */}
      <div hidden={tab!=='camera'}><Camera t={t} active={!onScreen && tab==='camera'} onMic={setMicLive}/></div>
      {!onScreen && (tab==='camera' || tab==='plan' && !t.classic) && (t.classic?.groups && t.rounds.length===1 ? <GroupTables t={t}/> : <LiveTable t={t}/>)}
    </div>
    {!onScreen && t.id === demoId && <div className="demo-hint">Dieses Turnier enthält Beispieldaten. {session.admin && <button onClick={() => show(<RemoveDemo/>)}>Beispieldaten entfernen</button>}</div>}
  </>
}

export function Tournaments({compact}:{compact:boolean}) {
  const {data,show,session} = useApp()
  const {stats,offline} = useTournamentStats(session.admin && data.tournaments.length ? '' : null)
  return <>
    <div className="page-title"><h1>Turniere</h1></div>
    {session.admin && offline && <StatsUnavailable/>}
    {data.tournaments.length === 0 && <div className="panel"><Empty title={session.admin?"Dein erstes Turnier":"Noch keine Turniere"} text={session.admin?"Starte mit mindestens zwei Spielern oder öffne zuerst die Anmeldung.":"Die Turnierleitung kann über ihren geheimen Admin-Link ein Turnier anlegen."}>
      {session.admin && <button className="btn primary" onClick={() => show(<Enrollment/>)}><Plus size={18}/>Turnier anlegen</button>}
    </Empty></div>}
    {[false,true].map(finished => {
      const list = data.tournaments.filter(t => t.finished === finished)
      if (!list.length) return null
      return <section className="tournament-list" key={String(finished)}>
        <h2>{finished ? 'Beendet' : 'Laufend'}</h2>
        {list.map(t => <div key={t.id} className={'panel cup-list-row'+(session.admin?' with-stats':'')}>
          <a href={linkTo(t)} className="tournament-item">
            <span className="tournament-img" style={t.image?{backgroundImage:'url('+t.image+')',backgroundSize:'cover'}:undefined}/>
            <span>
              <strong>{t.name}</strong>{t.id === demoId && <small className="sample">Beispiel</small>}
              <small>{kindName(t)}<span className="tournament-date">{prettyDate(t.date)}</span></small>
            </span>
            <span className="list-meta">{!session.admin && t.players.length+' Spieler · '}{t.rounds.length} {t.rounds.length === 1 ? 'Runde' : 'Runden'}</span><ChevronRight size={19}/>
          </a>
          {compact ? <button className="icon-btn list-details" aria-label={'Turnierdetails für '+t.name}
            aria-haspopup="dialog" onClick={()=>show(<MobileDetails t={t}/>)}><Info size={19}/></button>
            : <Reaction kind="tournament" id={t.id} label={'Turnier '+t.name}/>}
          {session.admin && <>
            <TournamentOptionsButton t={t} inList/>
            <TournamentSummary stats={stats.get(t.id)}/>
          </>}
        </div>)}
      </section>
    })}
  </>
}
