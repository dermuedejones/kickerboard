import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleDot, Flag, Maximize, Play, Trophy, Volume2, VolumeX, X } from 'lucide-react'
import { changesAtTable, sameFixture, type ArenaEvent, type Cue } from './arenaEvents'
import { ArenaShow } from './ArenaShow'
import { useMatchBoard } from './goalFeed'
import { StadiumAudio } from './stadiumAudio'
import type { Match, Tournament } from './types'
import './arena.css'

const lengths={goal:1850,win:3500,intro:2800}

function preferences() {
  const values={effects:false,volume:55}
  try {
    values.effects=localStorage.getItem('kicker-arena-effects')==='on'
    const volume=Number(localStorage.getItem('kicker-arena-volume')??55)
    if (Number.isFinite(volume) && volume>=0 && volume<=100) values.volume=volume
  } catch { /* Use the defaults in browsers without storage. */ }
  return values
}

function ArenaDialog({close,children}:{close:()=>void,children:React.ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const dialog=ref.current!
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  // A native dialog in the top layer also works when the board is fullscreen.
  return createPortal(<dialog className="stadium-dialog" ref={ref} aria-labelledby="stadium-title"
    onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current) close()}}>
    <div className="dialog-inner">
      <div className="dialog-title">
        <h2 id="stadium-title">Ton und Effekte</h2>
        <button type="button" className="icon-btn" aria-label="Schließen" onClick={close}><X size={21}/></button>
      </div>
      {children}
      <div className="actions"><button type="button" className="btn primary" onClick={close}>Fertig</button></div>
    </div>
  </dialog>,document.body)
}

export function useArena(t:Tournament,matches:Match[],first:Match|undefined,offline:boolean) {
  const live=useMatchBoard(first)
  const [prefs,setPrefs]=useState(preferences)
  const [settings,setSettings]=useState(false)
  const [sound,setSound]=useState(false)
  const [error,setError]=useState(false)
  const [event,setEvent]=useState<ArenaEvent>()
  const engine=useRef<StadiumAudio|null>(null)
  const next=useRef<Match|undefined>(undefined)
  const before=useRef({matches,first,live})
  const resumeAfter=useRef(0)
  const active=useRef<ArenaEvent|undefined>(undefined)
  const {volume,effects}=prefs

  useEffect(()=>{
    try {
      localStorage.setItem('kicker-arena-effects',effects?'on':'off')
      localStorage.setItem('kicker-arena-volume',String(volume))
    } catch { /* Preferences still apply to this display. */ }
    engine.current?.volume(volume)
  },[effects,volume])

  const mute=useCallback(()=>{
    engine.current?.close()
    engine.current=null
    setSound(false)
  },[])
  function toggleSound(enabled:boolean) {
    setError(false)
    if (!enabled) return mute()
    try {
      const audio=new StadiumAudio(volume)
      engine.current=audio
      setSound(true)
      void audio.enable().catch(()=>{
        if (engine.current===audio) {mute();setError(true)}
      })
    } catch {mute();setError(true)}
  }

  const clear=useCallback(()=>{
    active.current=undefined
    next.current=undefined
    setEvent(undefined)
    engine.current?.stop()
  },[])
  const start=useCallback((cue:ArenaEvent)=>{
    active.current=cue
    setEvent(cue)
    const audio=engine.current
    if (audio) void audio.play(cue.cue).catch(()=>{
      if (engine.current===audio) {mute();setError(true)}
    })
  },[mute])

  useEffect(()=>{
    function visibility() {
      // Consume the first schedule and counter refresh silently on return.
      resumeAfter.current=performance.now()+2200
      clear()
    }
    document.addEventListener('visibilitychange',visibility)
    return ()=>{
      document.removeEventListener('visibilitychange',visibility)
      engine.current?.close()
      engine.current=null
    }
  },[clear])
  useEffect(()=>{
    if (offline) {clear();resumeAfter.current=performance.now()+2200}
  },[offline,clear])

  useEffect(()=>{
    const last=before.current
    before.current={matches,first,live}
    if (settings || (!sound && !effects) || document.hidden || offline || performance.now()<resumeAfter.current) return
    const change=changesAtTable(last,before.current)
    const playing=active.current
    if (change.event) {
      next.current=change.event.cue==='win' ? change.intro : undefined
      start(change.event)
      return
    }
    if (playing?.cue==='win' && !playing.preview) {
      const game=matches.find(m=>m.id===playing.match.id)
      if (!sameFixture(game,playing.match) || game?.score?.join()!==playing.score?.join()) clear()
      else {
        if (change.changed) next.current=change.intro
        return
      }
    }
    if (change.intro) start({cue:'intro',match:change.intro})
    else if (change.undo || change.changed || (playing?.cue==='intro' && live?.goals.length && !playing.preview)) clear()
  },[matches,first,live,settings,offline,sound,effects,start,clear])

  const dismiss=useCallback(()=>{
    const preview=active.current?.preview
    clear()
    if (preview) setSettings(true)
  },[clear])
  useEffect(()=>{
    if (!event) return
    const end=window.setTimeout(()=>{
      const fixture=next.current
      next.current=undefined
      if (fixture && sameFixture(fixture,before.current.first) && !before.current.live?.goals.length && !document.hidden)
        start({cue:'intro',match:fixture})
      else dismiss()
    },lengths[event.cue])
    const skip=(e:KeyboardEvent)=>{
      if (e.key==='Escape' && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        e.stopPropagation()
        dismiss()
      }
    }
    window.addEventListener('keydown',skip,true)
    return ()=>{clearTimeout(end);window.removeEventListener('keydown',skip,true)}
  },[event,dismiss,start])

  function preview(cue:Cue) {
    const match=first ?? matches.at(-1) ?? {id:'',a:t.players.slice(0,1),b:t.players.slice(1,2),score:null}
    setSettings(false)
    start({cue,match,preview:true,side:cue==='intro'?undefined:'a',
      score:cue==='win'?[5,2]:cue==='goal'?[3,2]:undefined})
  }
  const audible=sound && volume>0
  const control=<button type="button" className="stadium-switch" data-enabled={audible || effects}
    data-error={error} title="Ton und Effekte" aria-label="Ton und Effekte" aria-haspopup="dialog"
    onClick={()=>{clear();setSettings(true)}}>
    {audible?<Volume2/>:<VolumeX/>}
  </button>
  const layers=<>
    {event && (effects || event.preview) && <ArenaShow key={event.cue+'-'+event.match.id+'-'+event.score?.join()}
      t={t} event={event} duration={lengths[event.cue]} dismiss={dismiss}/>}
    {settings && <ArenaDialog close={()=>setSettings(false)}>
      <label className="stadium-toggle">
        <Volume2/><strong>Stadionton</strong>
        <input type="checkbox" checked={sound} onChange={e=>toggleSound(e.target.checked)}/>
      </label>
      <div className="stadium-level">
        <label htmlFor="stadium-volume">Lautstärke</label>
        <input type="range" min="0" max="100" step="5" id="stadium-volume" value={volume}
          onChange={e=>setPrefs({...prefs,volume:Number(e.target.value)})}/>
        <output htmlFor="stadium-volume">{volume} %</output>
      </div>
      {error && <p className="alert" role="alert">Ton ist nicht verfügbar. Prüfe die Verbindung und aktiviere den Stadionton erneut.</p>}
      <label className="stadium-toggle">
        <Maximize/><strong>Vollbild-Effekte</strong>
        <input type="checkbox" checked={effects} onChange={e=>setPrefs({...prefs,effects:e.target.checked})}/>
      </label>
      <p className="hint small">Neue Paarungen, Tore und bestätigte Siege erscheinen kurz über dem ganzen Dashboard. Antippen zum Überspringen.</p>
      <h3>Vorschau</h3>
      <div className="stadium-examples">
        <button onClick={()=>preview('intro')}><Flag/>Einlauf</button>
        <button onClick={()=>preview('goal')}><CircleDot/>Tor</button>
        <button onClick={()=>preview('win')}><Trophy/>Sieg</button>
      </div>
      <p className="hint small">Die Vorschau ändert keine Ergebnisse. Der Ton gilt bis zum Verlassen des Dashboards. Lautstärke und Vollbild-Effekte bleiben in diesem Browser gespeichert.</p>
      {first && !live?.goals.length && (sound || effects) && <button className="btn outline stadium-start"
        onClick={()=>{setSettings(false);start({cue:'intro',match:first})}}><Play size={16}/>Aktuelle Partie vorstellen</button>}
    </ArenaDialog>}
  </>
  return {control,layers}
}
