import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { ArrowDown, ArrowUp, ChartNoAxesColumn, CheckCircle2, ChevronLeft, ChevronRight, GitFork, ListOrdered, Maximize, Minimize, Pause, Play, Swords, Trophy, Users, VideoOff, WifiOff, X } from 'lucide-react'
import { useArena } from './Arena'
import { DashboardPhoto } from './DashboardPhoto'
import { DeleteGameButton } from './DeleteGame'
import { Dismissible } from './Dismissible'
import { EncounterStack } from './EncounterHint'
import { EloNumber, signed } from './EloMotion'
import { useMatchBoard } from './goalFeed'
import { useFeed } from './Camera.tsx'
import { CameraSound } from './CameraSound'
import { AppearanceButton } from './appearance'
import { PlayoffBracket } from './PlayoffBracket'
import { classicWinner, groupTable, stageName } from './classic'
import { rankings, scoringFor, scoringLabel, scoringName, scoringText, scoringValue } from './elo'
import { displayName } from './policy'
import { latestResult, queued } from './schedule'
import type { Match, Tournament } from './types'
import { Avatar, games, linkTo, modeName, shortName, useApp } from './ui'
import './spectator.css'

function Clock() {
  const [time,setTime] = useState(new Date())
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 10000)
    return () => clearInterval(timer)
  },[])
  return <time>{time.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})}</time>
}

function ScreenControls({board,back}: {board:RefObject<HTMLElement|null>,back:string}) {
  const [full,setFull] = useState(false)
  const [hint,setHint] = useState(false)
  useEffect(() => {
    const element = board.current
    const resize = () => setFull(document.fullscreenElement === element)
    const key = (event:KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement && !event.repeat && !document.querySelector('dialog[open]')) location.replace(back)
    }
    document.addEventListener('fullscreenchange',resize)
    document.addEventListener('keydown',key)
    return () => {
      document.removeEventListener('fullscreenchange',resize)
      document.removeEventListener('keydown',key)
    }
  },[board,back])
  useEffect(()=>{
    if (!full || !navigator.wakeLock) return
    let active = true
    let lock:WakeLockSentinel | undefined
    async function keepAwake() {
      if (document.hidden || (lock && !lock.released)) return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (!active) await lock.release()
      } catch { /* Fullscreen still works if power saving blocks the wake lock. */ }
    }
    void keepAwake()
    document.addEventListener('visibilitychange',keepAwake)
    return () => {
      active = false
      document.removeEventListener('visibilitychange',keepAwake)
      void lock?.release()
    }
  },[full])
  useEffect(() => {
    if (!hint) return
    const timer = setTimeout(()=>setHint(false),5000)
    return () => clearTimeout(timer)
  },[hint])
  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await board.current!.requestFullscreen()
      setHint(false)
    } catch { setHint(true) }
  }
  const label = full ? 'Vollbild beenden' : 'Vollbild'
  return <>
    <button aria-label={label} title={label} onClick={toggle}>{full ? <Minimize/> : <Maximize/>}</button>
    <button aria-label="Dashboard schließen" title="Dashboard schließen" onClick={()=>location.replace(back)}><X/></button>
    {hint && <Dismissible className="tv-notice" role="status" label="Hinweis schließen" onDismiss={()=>setHint(false)}>
      Vollbild ist hier gesperrt oder nicht verfügbar. Am PC kannst du F11 verwenden.
    </Dismissible>}
  </>
}

type RowPosition = {index:number, center:number, value:string, points?:string}
const glide = 'cubic-bezier(.2,.82,.22,1)'

// Keep each player or pairing attached to its previous position, including
// when the last few queue slots expand to fill the panel.
function useRowMotion<T extends HTMLElement>(items:unknown[], page=0, capacity=0) {
  const list = useRef<T>(null)
  const previous = useRef<Map<string,RowPosition>>(null)
  const previousView = useRef({page,capacity})
  useEffect(()=>{
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    function stop() {
      if (preference.matches) list.current?.getAnimations({subtree:true}).forEach(animation=>animation.cancel())
    }
    preference.addEventListener('change',stop)
    return ()=>preference.removeEventListener('change',stop)
  },[])
  useLayoutEffect(()=>{
    const next = new Map<string,RowPosition>()
    const root = list.current
    const motion = root && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const samePage = page===previousView.current.page && capacity===previousView.current.capacity
    if (motion && page!==previousView.current.page && previous.current?.size) {
      root.animate?.([{opacity:.42},{opacity:1}],{duration:320,easing:'ease-out'})
    }
    const bounds = root?.getBoundingClientRect()
    for (const node of root?.children ?? []) {
      if (!(node instanceof HTMLElement) || !bounds) continue
      const id = node.dataset.match ?? node.dataset.player!
      const index = next.size
      const value = node.dataset.value!
      const points = node.dataset.points
      const rect = node.getBoundingClientRect()
      const center = (rect.top-bounds.top+rect.height/2)/Math.max(1,bounds.height)
      next.set(id,{index,center,value,points})
      if (!motion || !samePage || !previous.current || !node.animate) continue
      const last = previous.current.get(id)
      if (last && last.value===value && index===last.index && previous.current.size===items.length) continue

      const distance = last ? Math.round((last.center-center)*bounds.height) : 0
      if (!last) {
        node.animate([{transform:'translateX(6%)',opacity:0},{transform:'none',opacity:1}],
          {duration:480,delay:Math.min(index,3)*55,fill:'backwards',easing:glide})
      } else if (distance) {
        // Fade dropping rows a little at crossings so the moving names stay legible.
        node.animate([
          {transform:'translateY('+distance+'px)',opacity:1},
          {opacity:distance<0 ? .4 : 1,offset:.34},
          {transform:'none',opacity:1},
        ],{duration:580,easing:glide})
      }
      const rises = !last || index<last.index
      node.animate([{backgroundColor:rises?'var(--tv-move)':'var(--tv-update)'},{}],
        {duration:1550,easing:'ease-out'})
      if (rises) {
        node.querySelector('.tv-rank,.tv-position')?.animate([
          {transform:'scale(.86)'},{transform:'scale(1.14)',offset:.42},{transform:'none'},
        ],{delay:240,duration:480,easing:'ease-out'})
      }
      if (last && points!==last.points) {
        node.lastElementChild?.animate([
          {transform:'translateY(12%)',opacity:.55},{transform:'none',color:'var(--lime)',opacity:1,offset:.28},{}
        ],{duration:1100,easing:'ease-out'})
      }
    }
    previous.current = next
    previousView.current = {page,capacity}
  },[items,page,capacity])
  return list
}

function Team({ids,compact=true,showElo=false}: {ids:string[],compact?:boolean,showElo?:boolean}) {
  const {players,elo} = useApp()
  return <div className="tv-team">{ids.map(id=>{
    const player = players.get(id)!
    const name = displayName(player)
    const change = showElo && elo?.changes.get(id)
    const delta = change && signed(change.to-change.from)
    return <span key={id} title={name}><Avatar player={player}/><b>{compact && ids.length > 1 ? shortName(name) : name}</b>
      {delta && <small className="elo-badge" data-delta={delta} aria-label={elo?.label+' '+delta}>{delta}</small>}
    </span>
  })}</div>
}

function SideName({ids}:{ids:string[]}) {
  const {players} = useApp()
  const names = ids.map(id=>displayName(players.get(id)!))
  return <span className="tv-side-name" title={names.join(' & ')}>
    {names.length === 2 ? <><span>{shortName(names[0])}</span> &amp; <span>{shortName(names[1])}</span></> : <span>{names[0]}</span>}
  </span>
}

function Matchup({t,match,number,live,paused}:{t:Tournament,match:Match,number:number,live:boolean,paused:boolean}) {
  const {players} = useApp()
  const current=useMatchBoard(match)
  // The goal feed can advance a poll before the result and new lineup arrive.
  // Keep the score on this keyed matchup instead of briefly reverting to VS.
  const [held,setHeld]=useState<typeof current>()
  useEffect(()=>{
    if (current) {
      setHeld(current.goals.length ? current : undefined)
      return
    }
    const timer=setTimeout(()=>setHeld(undefined),2500)
    return ()=>clearTimeout(timer)
  },[current])
  const board=current ?? held
  const previous=useRef(board)
  const [flash,setFlash]=useState<typeof board>()
  useEffect(()=>{
    const last=previous.current
    previous.current=board
    // No celebration on page load, undo, or when returning to the board.
    if (!board || !last || board.goals.length<=last.goals.length) {
      setFlash(undefined)
      return
    }
    setFlash(board)
    const timer=setTimeout(()=>setFlash(undefined),1750)
    return ()=>clearTimeout(timer)
  },[board])
  const scored=flash?.goals.at(-1)
  const hasGoals=!!board?.goals.length
  const label=!current && held?'Wird aktualisiert':board?.score.includes(5)?'Endstand prüfen':board?.score.includes(4)?'Matchball':hasGoals?'Live-Spielstand':paused?'Nächstes Spiel':'Jetzt am Tisch'
  const side = (ids:string[])=><div className="tv-side">
    {!live && <div className="tv-portraits">{ids.map(id=><Avatar player={players.get(id)!} size={100} key={id}/>)}</div>}
    <SideName ids={ids}/>
  </div>
  return <>
  <div className={'tv-matchup'+(live?' tv-overlay':'')} data-match={match.id}>
    <div className="tv-feature">
      <div className="tv-game-label">
        <strong>{label}</strong>
        <span>{match.extra ? 'Zusatzspiel Z' : 'Spiel '}{number}<span> · {modeName(match)}</span></span>
      </div>
      <div className="tv-duel">{side(match.a)}
        <EncounterStack match={match}>
          {hasGoals ? <strong className="tv-running" aria-live="polite">
            <b key={'a'+board.score[0]}>{board.score[0]}</b> : <b key={'b'+board.score[1]}>{board.score[1]}</b>
          </strong> : <b>VS</b>}
        </EncounterStack>
        {side(match.b)}
      </div>
    </div>
    <DeleteGameButton t={t} match={match}/>
  </div>
  {scored && flash && <div className={'tv-goal-flare for-'+scored} key={flash.revision} aria-hidden="true">
    <div><strong>{flash.score.includes(5)?'5. Tor!':'Tor!'}</strong>
      <SideName ids={match[scored]}/>
      <b>{flash.score.join(' : ')}</b>
    </div>
  </div>}
  </>
}

// Keep announcements separate from the latest stored score. A reload, a
// reshuffle or a correction must not replay old games as new victories.
function useNewResult(matches:Match[]) {
  const before = useRef(matches)
  const [announcements,setAnnouncements] = useState<string[]>([])
  useEffect(()=>{
    if (before.current === matches) return
    const pending = new Set(before.current.filter(m=>!m.score && !m.skipped).map(m=>m.id))
    const finished = matches.filter(m=>m.score && pending.has(m.id))
      .sort((a,b)=>(a.playedAt ?? 0)-(b.playedAt ?? 0))
    before.current = matches
    setAnnouncements(ids=>[...ids.filter(id=>matches.some(m=>m.id===id && m.score)),...finished.map(m=>m.id)].slice(-3))
  },[matches])
  const id = announcements[0]
  const dismiss = useCallback(()=>setAnnouncements(ids=>ids.filter(current=>current!==id)),[id])
  useEffect(()=>{
    if (!id) return
    const timer = setTimeout(dismiss,5000)
    return () => clearTimeout(timer)
  },[id,dismiss])
  return {result:id ? matches.find(m=>m.id===id && m.score) : undefined,dismiss}
}

function CameraScreen({t,matches,pending,offline}: {t:Tournament,matches:Match[],pending:Match[],offline:boolean}) {
  const {elo} = useApp()
  const [viewing,setViewing] = useState(!document.hidden)
  const [photo,setPhoto] = useState(false)
  useEffect(()=>{
    const update = () => setViewing(!document.hidden)
    document.addEventListener('visibilitychange',update)
    return () => document.removeEventListener('visibilitychange',update)
  },[])
  const camera = '/api/camera/'+encodeURIComponent(t.id)
  const {picture,status,audio} = useFeed(camera+'?public=1', viewing && !t.finished)
  const live = !t.finished && status === 'live'
  const {result,dismiss} = useNewResult(matches)
  const last = useMemo(()=>latestResult(matches),[matches])
  // When the feature yields to a photo or a live result, keep its pairing at the top of the queue.
  const featured = !offline && !photo && !(live && result) ? pending[0] : undefined
  const queue = useMemo(()=>featured ? pending.slice(1) : pending.slice(0,3),[pending,featured])
  const paused = t.queue?.mode==='rolling' && t.queue.pausedAt !== undefined
  const schedule:Match[] = featured?.extra ? t.extraGames ?? [] :
    featured && !t.classic ? t.rounds.find(r=>r.matches.includes(featured))!.matches : matches
  const match = result ?? (!live ? last : undefined)
  const compact = featured && !result
  const showElo = !!result && elo?.matches.length===1 && elo.matches[0].id===result.id
  const score = match?.score && <>
    <div className="tv-scorelabel">{(result || compact) && <CheckCircle2 size={17}/>}{result?'Spiel beendet':'Letztes Ergebnis'}{showElo && ' · '+elo.label}</div>
    <div className="tv-versus">
      {compact ? <SideName ids={match.a}/> : <Team ids={match.a} showElo={showElo}/>}
      <strong className="tv-score"><b className={match.score[0]===5?'winner':''}>{match.score[0]}</b>:<b className={match.score[1]===5?'winner':''}>{match.score[1]}</b></strong>
      {compact ? <SideName ids={match.b}/> : <Team ids={match.b} showElo={showElo}/>}
    </div>
  </>
  return <>
    <section className={'tv-camera'+(live?' tv-live':'')} aria-label="Tischkamera">
      {!live && <div className="tv-poster" style={t.image ? {backgroundImage:'url('+t.image+')'} : undefined}/>}
      <img ref={picture} hidden={!live} alt={'Livebild vom Kickertisch · '+t.name}/>
      <div className={'tv-feed-state'+(live?' on':'')}>
        {live ? <><i/>Live</> : t.finished ? <><Trophy size={16}/>Turnier beendet</> :
          <><VideoOff size={16}/>{status==='unavailable' ? 'Verbindung unterbrochen' : 'Kamera offline'}</>}
        {viewing && live && audio && <CameraSound key={audio} url={camera} streamId={audio} dashboard/>}
      </div>
      {featured && <Matchup key={featured.id} t={t} match={featured} number={schedule.indexOf(featured)+1} live={live} paused={paused}/>}
      {viewing && <DashboardPhoto tournamentId={t.id} onVisible={setPhoto}/>}
      <div className="tv-announcements" aria-live="polite" aria-atomic="true">
        {result ? <Dismissible key={result.id} className="tv-scorebar tv-result" label="Ergebnismeldung schließen" onDismiss={dismiss}>
          {score}
        </Dismissible> : score && <div className={'tv-scorebar'+(compact?' tv-recent':'')}>{score}</div>}
      </div>
    </section>
    <Upcoming t={t} queue={queue} featured={!!featured} paused={paused}/>
  </>
}

function Upcoming({t,queue,featured,paused}: {t:Tournament,queue:Match[],featured:boolean,paused:boolean}) {
  const list = useRowMotion<HTMLOListElement>(queue)
  const winner = useMemo(()=>t.classic && classicWinner(t),[t])
  if (winner && !queue.length) return <section className="tv-queue tv-panel tv-champion">
    <div className="tv-section-head"><h2><Trophy/>Turniersieger</h2></div>
    <Team ids={winner}/>
  </section>
  return <section className={'tv-queue tv-panel'+(featured?' tv-after':'')}>
    <div className="tv-section-head">
      <h2><ListOrdered/>{featured ? 'Danach am Tisch' : 'Nächste Spiele'}</h2>
      {paused && <small><Pause size={14}/>Planung pausiert</small>}
    </div>
    {queue.length ? <ol ref={list}>{queue.map((match,i)=>
      <li key={match.id} data-match={match.id} data-value={JSON.stringify([match.a,match.b])}>
        <span className="tv-position">{String(i+1).padStart(2,'0')}</span>
        <div className="tv-versus">
          <Team ids={match.a} compact={false}/>
          <EncounterStack match={match}><em>vs</em></EncounterStack>
          <Team ids={match.b} compact={false}/>
        </div>
        <DeleteGameButton t={t} match={match}/>
      </li>)}</ol> :
      <p className="tv-empty">{t.finished ? 'Turnier beendet' : paused ? 'Die Spielplanung ist pausiert.' : featured ? 'Keine weiteren Spiele geplant' : 'Keine offenen Spiele'}</p>}
  </section>
}

// Compare actual ranks across the whole field, independent of page and row index.
function useRankChanges(tables:{ids:string[],rank:number,played:number}[][]) {
  const previous = useRef(new Map<string,number>())
  const [changes,setChanges] = useState(new Map<string,number>())
  useEffect(()=>{
    const ranks = new Map<string,number>()
    const moved = new Map<string,number>()
    for (const table of tables) for (const row of table) {
      if (!row.played) continue
      const id = row.ids[0]
      const last = previous.current.get(id)
      if (last && last!==row.rank) moved.set(id,last-row.rank)
      ranks.set(id,row.rank)
    }
    previous.current = ranks
    if (moved.size) setChanges(moved)
  },[tables])
  useEffect(()=>{
    if (!changes.size) return
    const timer = setTimeout(()=>setChanges(new Map()),8000)
    return ()=>clearTimeout(timer)
  },[changes])
  return changes
}

function Standings({t,matches}: {t:Tournament,matches:Match[]}) {
  const {players,data,elo} = useApp()
  const groups = t.rounds.length === 1 ? t.classic?.groups : undefined
  const teams = !!groups && t.classic?.format !== 'single'
  const {method,settings,encounters} = scoringFor(data.settings,t)
  const tables = useMemo(()=>groups
    ? groups.map((_,i)=>groupTable(t,i).map((row,j)=>({...row,rank:j+1,value:row.points,text:String(row.points)})))
    : [rankings(matches,settings,'all',t.players,method,data.players,encounters).map(row=>({
        ...row,ids:[row.id],value:scoringValue(row,method),text:scoringText(row,method),
      }))],
    [groups,t,matches,settings,method,data.players,encounters])
  const changes = useRankChanges(tables)
  const [capacity,setCapacity] = useState(10)
  const [page,setPage] = useState(0)
  const [rotate,setRotate] = useState(true)
  // Keep the last part of a large group on its own page, even if the next group would fit.
  const slides = useMemo(()=>tables.flatMap((rows,group)=>
    Array.from({length:Math.max(1,Math.ceil(rows.length/capacity))},(_,i)=>({
      group, shown:rows.slice(i*capacity,(i+1)*capacity),
    }))),[tables,capacity])
  const pages = slides.length
  const current = Math.min(page,pages-1)
  const {group,shown} = slides[current]
  const hasRows = shown.length > 0
  useEffect(()=>{
    if (pages<2 || !rotate) return
    const timer = setTimeout(()=>setPage((current+1)%pages),12000)
    return () => clearTimeout(timer)
  },[current,pages,rotate])
  const body = useRowMotion<HTMLTableSectionElement>(shown,current,capacity)
  const singlePageRows = tables.length === 1 ? tables[0].length : Infinity
  useLayoutEffect(()=>{
    if (!hasRows || !body.current) return
    const observer = new ResizeObserver(([entry])=>{
      const {height,width} = entry.contentRect
      const rowHeight = teams ? Math.max(52,Math.min(142,width*.165)) : Math.max(38,Math.min(96,width*.116))
      // On resize the existing pager may be the only thing keeping a final row offscreen.
      const pager = entry.target.closest('.tv-standings')?.querySelector<HTMLElement>('.tv-pages')
      const full = height + (pager?.offsetHeight ?? 0)
      const available = full >= singlePageRows * rowHeight ? full : height
      setCapacity(Math.max(teams ? 2 : 3,Math.floor(available/rowHeight)))
    })
    observer.observe(body.current)
    return () => observer.disconnect()
  },[body,hasRows,teams,singlePageRows])
  const toggle = rotate ? 'Seitenwechsel pausieren' : 'Seitenwechsel fortsetzen'
  const ranking = method === 'elo' ? 'Turnier-Elo' : scoringName(method)
  const title = groups ? 'Gruppe '+String.fromCharCode(65+group) : t.classic ? ranking : t.finished ? 'Abschlusstabelle' : 'Live-Tabelle'
  return <aside className="tv-standings tv-panel">
    <div className="tv-section-head">
      <h2><ChartNoAxesColumn/>{title}</h2>
      <small><Users size={16}/>{tables[group].length} {teams ? 'Teams' : 'Spieler'}</small>
    </div>
    <div className={'tv-table'+(groups?' tv-group-table':'')} data-method={groups ? undefined : method}>
      {hasRows ? <table>
        <thead><tr><th>#</th><th>{teams?'Team':'Spieler'}</th>{!groups && method==='encounters' ? <th title="Begegnungen">Beg.</th> : <th title="Spiele">Sp.</th>}
          {groups ? <><th>Tore</th><th title="Tordifferenz">Diff.</th><th>Pkt.</th></> :
            <><th title="Siege">S</th><th title="Niederlagen">N</th><th title={scoringName(method)}>{scoringLabel(method)}</th></>}
        </tr></thead>
        <tbody ref={body}>{shown.map(row=>{
          const rank = groups || row.played ? row.rank : 0
          const diff = row.goalsFor-row.goalsAgainst
          const change = changes.get(row.ids[0])
          return <tr key={row.ids[0]} data-player={row.ids[0]} data-points={row.value} data-value={[row.rank,row.played,row.wins,row.value,groups && diff].join('/')}>
            <td><span className={'tv-rank r'+rank}>{rank || '–'}</span></td>
            <td>
              {row.ids.map(id=><div className="tv-player" key={id}><Avatar player={players.get(id)!}/><span>{displayName(players.get(id)!)}</span></div>)}
              {change && <span className={'tv-change '+(change>0?'up':'down')} aria-label={'Rangänderung '+(change>0?'+':'')+change}>
                {change>0?<ArrowUp/>:<ArrowDown/>}{Math.abs(change)}
              </span>}
            </td>
            <td>{row.played}</td>
            {groups ? <><td>{row.goalsFor}:{row.goalsAgainst}</td><td>{diff>0 && '+'}{diff}</td></> :
              <><td>{row.wins}</td><td>{row.losses}</td></>}
            <td>{!groups && method==='elo' ? <EloNumber value={row.value} change={elo?.changes.get(row.ids[0])}/> : row.text}</td>
          </tr>
        })}</tbody>
      </table> : <p className="tv-empty">Noch keine Teilnehmer</p>}
    </div>
    {pages>1 && <div className="tv-pages">
      <button aria-label="Vorherige Tabellenseite" onClick={()=>setPage((current+pages-1)%pages)}><ChevronLeft/></button>
      <span>{current+1} / {pages}</span>
      <button aria-label="Nächste Tabellenseite" onClick={()=>setPage((current+1)%pages)}><ChevronRight/></button>
      <button aria-label={toggle} title={toggle} onClick={()=>setRotate(!rotate)}>{rotate?<Pause/>:<Play/>}</button>
    </div>}
  </aside>
}

// Keep the camera and standings mounted while showing the draw. This preserves
// the stream, pagination and goal counter across slide changes.
function usePlayoffSlides(enabled:boolean,first?:Match) {
  const [tree,setTree]=useState(false)
  const [rotate,setRotate]=useState(true)
  const live=useMatchBoard(first)
  useEffect(()=>{
    if(!enabled) {setTree(false);setRotate(true)}
  },[enabled])
  useEffect(()=>{
    if (!enabled || !rotate) return
    // Let a live goal take precedence over a scheduled slide.
    if (live?.goals.length) setTree(false)
  },[enabled,live,rotate])
  useEffect(()=>{
    if (!enabled || !rotate) return
    const timer=setInterval(()=>{
      if (!document.hidden && !document.querySelector('dialog[open]')) setTree(!tree)
    },tree ? 12000 : 24000)
    return ()=>clearInterval(timer)
  },[enabled,tree,rotate,live])
  const show=tree && enabled
  const switchLabel=show?'Tabelle anzeigen':'K.-o.-Baum anzeigen'
  const pauseLabel=rotate?'Ansichtswechsel pausieren':'Ansichtswechsel fortsetzen'
  return {show,pin:()=>setRotate(false),controls:enabled && <div className="tv-slide-buttons">
    <button type="button" aria-label={switchLabel} title={switchLabel} onClick={()=>{setTree(!show);setRotate(false)}}>
      {show?<ChartNoAxesColumn/>:<GitFork className="tv-fork"/>}
    </button>
    <button type="button" aria-label={pauseLabel} title={pauseLabel} onClick={()=>setRotate(!rotate)}>
      {rotate?<Pause/>:<Play/>}
    </button>
  </div>}
}

export function SpectatorBoard({t,offline}: {t:Tournament,offline:boolean}) {
  const {branding} = useApp()
  const board = useRef<HTMLElement>(null)
  const matches = useMemo(()=>games(t),[t])
  const pending = useMemo(()=>t.finished ? [] : queued(t).slice(0,4),[t])
  const played = matches.filter(m=>m.score).length
  const arena=useArena(t,matches,pending[0],offline)
  const slides=usePlayoffSlides(!!t.classic && t.rounds.length>1,pending[0])
  return <section className="tv-board" data-bracket={slides.show} ref={board} aria-label="Dashboard">
    <div className={'tv-titlebar'+(t.classic && t.rounds.length ? ' tv-classic-head' : '')}>
      <img src={branding.icon || '/mark.svg'} alt={branding.title}/>
      <h1 title={t.name}>{t.name}</h1>
      {!offline && pending.length>0 && t.queue?.pausedAt===undefined &&
        <span className="tv-playing" title="Turnier läuft">Live</span>}
      {pending[0]?.extra ? <span className="tv-round">Zusatzspiel</span> :
        !!t.rounds.length && <span className="tv-round">{stageName(t,t.rounds.length-1)}</span>}
      <div className="tv-controls">
        {offline ? <strong role="alert"><WifiOff size={18}/>Offline</strong> :
          <span><Swords size={18}/>{played} {played===1?'Spiel':'Spiele'}</span>}
        <Clock/>
        {slides.controls}
        {arena.control}
        <AppearanceButton dashboard/>
        <ScreenControls board={board} back={linkTo(t)}/>
      </div>
    </div>
    <CameraScreen t={t} matches={matches} pending={pending} offline={offline}/>
    <Standings t={t} matches={matches} key={t.classic && t.rounds.length === 1 ? 'groups' : t.scoring?.mode ?? 'elo'}/>
    {slides.show && <PlayoffBracket t={t} dashboard interact={slides.pin}/>}
    {arena.layers}
  </section>
}
