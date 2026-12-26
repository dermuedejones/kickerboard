import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight, ImagePlus, Sparkles, X } from 'lucide-react'
import type { QueueSettings, Tournament } from './types'
import { outstanding, queueDefaults, reconcile, rollingRound, stoppedQueue } from './schedule'
import { ClassicChoice } from './ClassicSetup'
import { LegacyRounds } from './LegacyRounds'
import { mergeLegacyRounds, type LegacyRange } from './legacy'
import { isOpen } from './policy'
import { Actions, AppContext, Dialog, replace, Select, useApp } from './ui'

export const formats = { auto:'Automatisch', single:'Einzel', mixed:'Einzel gegen Doppel', double:'Doppel' }
export const strategies = {throughput:'Möglichst viele Spieler einsetzen', balanced:'Anzahl der Einsätze ausgleichen'}
export const kingStrategies = {throughput:'Längste Wartezeit zuerst', balanced:'Wenigste Einsätze zuerst'}
export const minimum = {auto:2,single:2,mixed:3,double:4}

const limits = [
  {field:'window',label:'Vorschau',min:1,max:50},
  {field:'limit',label:'Spiellimit',min:0,max:100000},
  {field:'minutes',label:'Minuten',min:0,max:525600},
] as const
function validLimit(q:QueueSettings, {field,min,max}:typeof limits[number]) {
  return Number.isInteger(q[field]) && q[field] >= min && q[field] <= max
}
export const validQueue = (q:QueueSettings) => limits.every(limit=>validLimit(q,limit))
  && (!q.king || q.mode==='rolling' && q.window===1 && (q.format==='single' || q.format==='double'))
  && (!q.challenge || q.mode==='manual' && q.format==='single')

export function QueueFields({q,update,initial=queueDefaults,locked=false}: {
  q:QueueSettings,update:(value:QueueSettings)=>void,initial?:QueueSettings,locked?:boolean
}) {
  const normal = useRef(initial.king || initial.challenge ? queueDefaults : initial)
  const mode = q.king ? 'king' : q.challenge ? 'challenge' : q.mode
  function change(patch:Partial<QueueSettings>) {
    const next = {...q,...patch}
    // Hidden fields still need to pass server validation in manual mode.
    if (patch.mode === 'manual') {
      for (const limit of limits) if (!validLimit(next,limit)) next[limit.field] = initial[limit.field]
    }
    update(next)
  }
  function setMode(next:string) {
    // Keep normal queue preferences if an organiser tries a mode then switches back.
    if (!q.king && !q.challenge) normal.current = q
    change({
      mode: next==='king' || next==='rolling' ? 'rolling' : 'manual',
      king: next==='king' || undefined, challenge: next==='challenge' || undefined,
      window: next==='king' ? 1 : normal.current.window,
      format: next==='challenge' ? 'single' : next==='king' ?
        (normal.current.format==='double' ? 'double' : 'single') : normal.current.format,
      pause: next==='challenge' ? 'postpone' : q.challenge ? normal.current.pause : q.pause,
    })
  }
  const invalid = limits.find(limit=>!validLimit(q,limit))
  return <div className="queue-fields">
    <label className="field">Spielplanung
      <Select label="Spielplanung" value={mode} onChange={setMode} disabled={locked && (q.king || q.challenge)}>
        <option value="manual">Runden manuell starten</option><option value="rolling">Fortlaufende Warteschlange</option>
        <option value="king" disabled={locked && !q.king}>König des Tisches</option>
        <option value="challenge" disabled={locked && !q.challenge}>Herausforderungen</option>
      </Select>
    </label>
    {locked && <p className="hint small">{q.king || q.challenge
      ? 'Beende zuerst die laufende Runde oder schließe die Herausforderung ab, um den Modus zu wechseln.'
      : '„König des Tisches“ und „Herausforderungen“ sind verfügbar, sobald die Runde beendet und alle Spiele abgeschlossen sind.'}</p>}
    {q.challenge ? <p className="hint small">Aktive Spieler fordern sich zum Einzel heraus. Die Partie beginnt erst nach Zusage. Es läuft immer nur eine Herausforderung.</p> : <>
    {q.king && <p className="hint small">Wer zuletzt gewonnen hat, bleibt am Tisch – im Doppel als Team. Erst nach dem Ergebnis wird das nächste Spiel ausgelost. Wartende haben Vorrang vor einer direkten Revanche.</p>}
    <div className="plan-options">
      <label className="field">Strategie
        <Select label="Strategie" value={q.strategy} onChange={s=>change({strategy:s as QueueSettings['strategy']})}>
          {Object.entries(q.king ? kingStrategies : strategies).map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </Select>
      </label>
      <label className="field">Spielform
        <Select label="Standard-Spielform" value={q.format} disabled={!!q.king && locked} onChange={s=>change({format:s as QueueSettings['format']})}>
          {Object.entries(formats).filter(([v])=>!q.king || v==='single' || v==='double').map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </Select>
      </label>
    </div>
    <label className="field">Bei einer Spielerpause
      <Select label="Bei einer Spielerpause" value={q.pause} onChange={s=>change({pause:s as QueueSettings['pause']})}>
        <option value="postpone">Spiele bis zur Rückkehr verschieben</option>
        <option value="skip">Offene Spiele dauerhaft überspringen</option>
      </Select>
    </label>
    {q.king && <p className="hint small">{q.pause==='postpone'
      ? 'Bei einer Pause wartet die Partie bis zur Rückkehr. Die Rundenzeit läuft weiter.'
      : 'Bei einer Pause wird die Partie übersprungen. Pausiert jemand von der Siegerseite, werden beide Seiten neu ausgelost.'}</p>}
    {q.mode === 'rolling' && <>
      <div className="limit-fields" style={q.king ? {gridTemplateColumns:'repeat(2,minmax(0,1fr))'} : undefined}>
        {limits.filter(limit=>!q.king || limit.field!=='window').map(limit=><label key={limit.field} className="field">{limit.label}
          <input type="number" inputMode="numeric" min={limit.min} max={limit.max} aria-invalid={!validLimit(q,limit)}
            value={Number.isNaN(q[limit.field])?'':q[limit.field]} onChange={e=>change({[limit.field]:e.target.valueAsNumber})}/>
        </label>)}
      </div>
      {invalid && <p className="alert" role="alert">Gib für „{invalid.label}“ eine ganze Zahl von {invalid.min} bis {invalid.max} ein.</p>}
      <p className="hint small">{!q.king && 'Die Vorschau hält 1–50 Spiele bereit. '}Das Spiellimit gilt für das Turnier, die Minuten für die jeweilige Runde ohne Planungspausen. 0 bedeutet unbegrenzt. Beim Erreichen eines Limits endet die Runde und alle ausstehenden Spiele der Runde werden abgesagt.</p>
    </>}
    </>}
  </div>
}

type SwitchProps = {value:boolean,onChange:(on:boolean)=>void}

function TournamentSwitch({label,hint,value,onChange}:SwitchProps & {label:string,hint:string}) {
  const hintId = useId()
  return <label className="switch-line">
    <span>{label}<small id={hintId}>{hint}</small></span>
    <input type="checkbox" role="switch" aria-label={label} aria-describedby={hintId}
      checked={value} onChange={e=>onChange(e.target.checked)}/>
  </label>
}

export function Registration(props:SwitchProps) {
  return <TournamentSwitch {...props} label="Anmeldung öffnen" hint="Spieler können sich selbst eintragen."/>
}

export function PlayerExtraGames(props:SwitchProps) {
  return <TournamentSwitch {...props} label="Spieler dürfen Spiele einschieben"
    hint="Die Freigabe gilt für alle Teilnehmer. Die Turnierleitung darf immer Spiele einschieben."/>
}

async function coverImage(blob:Blob) {
  const bitmap = await createImageBitmap(blob)
  try {
    const scale = Math.min(1,1440/bitmap.width,1024/bitmap.height)
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Das Turnierbild konnte nicht verarbeitet werden.')
    // Retry locally from the original bitmap. Generation may incur a charge.
    for (const factor of [1,.75,.5]) {
      canvas.width = Math.max(1,Math.round(bitmap.width*scale*factor))
      canvas.height = Math.max(1,Math.round(bitmap.height*scale*factor))
      context.drawImage(bitmap,0,0,canvas.width,canvas.height)
      for (const quality of [.80,.68]) {
        const url = canvas.toDataURL('image/jpeg',quality)
        if (url.startsWith('data:image/jpeg;base64,') && url.length <= 900000) return url
      }
    }
    throw new Error('Das Turnierbild konnte nicht ausreichend verkleinert werden.')
  } finally {
    bitmap.close()
  }
}

export function Artwork({name,description,setDescription,image,setImage,loading,onLoading}:{
  name:string,description:string,setDescription:(s:string)=>void,image:string,setImage:(s:string)=>void,loading:boolean,onLoading:(v:boolean)=>void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [ai,setAi] = useState(false)
  const [key,setKey] = useState('')
  const [configured,setConfigured] = useState<boolean|null>(null)
  useEffect(() => {
    if (!ai) return
    const controller = new AbortController()
    fetch('/api/art',{signal:controller.signal,cache:'no-store'})
      .then(async response => response.ok ? (await response.json()).configured : null)
      .then(value => { if (!controller.signal.aborted) setConfigured(value) })
      .catch(() => { if (!controller.signal.aborted) setConfigured(null) })
    return () => controller.abort()
  },[ai])
  const [custom,setCustom] = useState<string|null>(null)
  const [error,setError] = useState('')
  const prompt = custom ?? ('Breites atmosphärisches Turnierbild für „' + (name.trim() || 'Tischkicker') + '“. ' + description.trim() + ' Nahaufnahme von Tischkickerfiguren auf grünem Spielfeld. Sportliche Fotografie, Hauptmotiv rechts in der Bildmitte, für einen flachen Banner, ohne Schrift.')
  async function load(file?:Blob) {
    onLoading(true)
    setError('')
    try {
      if (!file) {
        setKey('')
        const response = await fetch('/api/art',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,prompt})})
          .catch(() => { throw new Error('Verbindung zum Server unterbrochen. Prüfe vor einem neuen Versuch den API-Verbrauch.') })
        const result = await response.json().catch(() => null)
        if (!response.ok || !result?.image) throw new Error(result?.error || 'Keine Bildantwort vom Server. Prüfe vor einem neuen Versuch den API-Verbrauch.')
        file = await (await fetch(result.image)).blob()
      }
      setImage(await coverImage(file))
      setAi(false)
    } catch (e) {
      setError(e instanceof Error && e.name === 'Error' ? e.message : 'Das Bild konnte nicht geladen werden.')
    } finally {onLoading(false)}
  }
  return <div className="artwork">
    <label className="field">Beschreibung (optional)<textarea value={description} placeholder="Ort, Anlass und Besonderheiten" maxLength={600} rows={2} onChange={e=>setDescription(e.target.value)}/></label>
    {image && <div className="art-preview"><img src={image} alt="Turnierbild"/><button type="button" className="icon-btn" aria-label="Bild entfernen" onClick={()=>setImage('')}><X size={17}/></button></div>}
    <div className="art-buttons">
      <button type="button" className="btn outline" disabled={loading} onClick={()=>fileInput.current?.click()}><ImagePlus size={16}/>Foto hochladen</button>
      <input ref={fileInput} hidden disabled={loading} type="file" aria-label="Turnierbild hochladen" accept="image/*" onChange={e=>{
        if(e.target.files?.[0])load(e.target.files[0])
        e.target.value=''
      }}/>
      <button type="button" className="btn outline" disabled={loading} onClick={()=>{setKey('');setAi(!ai)}}><Sparkles size={16}/>Bild generieren</button>
    </div>
    {ai && <div className="art-prompt">
      <label className="field">Bildbeschreibung<textarea aria-label="Bildbeschreibung" value={prompt} maxLength={3000} rows={5} onChange={e=>setCustom(e.target.value)}/></label>
      <button type="button" className="text-button" onClick={()=>setCustom(null)}>Aus Name und Beschreibung übernehmen</button>
      {configured && <p className="hint small">Auf dem Server ist ein API-Schlüssel hinterlegt.{window.isSecureContext && ' Lass das Feld leer, um ihn zu verwenden.'}</p>}
      {window.isSecureContext && <label className="field">OpenAI API-Key<input type="password" autoComplete="off" disabled={loading} placeholder={configured ? 'Optionaler eigener Schlüssel' : 'API-Schlüssel eingeben'} value={key} onChange={e=>setKey(e.target.value)}/></label>}
      <p className="hint small">OpenAI erhält die Bildbeschreibung und kann Kosten berechnen. Eingaben im Schlüsselfeld gelten nur für diese Anfrage.{!window.isSecureContext && !configured && ' Nutze OPENAI_API_KEY auf dem Server oder öffne localhost bzw. HTTPS.'}</p>
      <button type="button" className="btn primary" disabled={!prompt.trim() || loading} onClick={()=>load()}><Sparkles size={16}/>{loading ? 'Wird generiert …' : 'Mit OpenAI generieren'}</button>
    </div>}
    {error && <p className="alert">{error}</p>}
  </div>
}

function planningWarning(t:Tournament) {
  const q = t.queue
  if (!q || t.finished || (!(q.pause==='skip' && t.paused?.length) && !(q.roundId && (q.minutes || q.limit)))) return ''
  // Use the server's ordering of timeouts, skips and game limits. Disabling
  // refills keeps the original clock and prevents new draws during preview.
  const preview = {...structuredClone(t),queue:{...q,running:false}}
  const active = rollingRound(preview)
  if (!reconcile(preview)) return ''
  let skipped = 0, cancelled = 0
  for (const [i,r] of preview.rounds.entries()) {
    for (const [j,m] of r.matches.entries()) {
      if (!outstanding(t.rounds[i].matches[j])) continue
      if (m.cancelled) cancelled++
      else if (m.skipped) skipped++
    }
  }
  preview.extraGames?.forEach((m,i)=>{
    if (!outstanding(t.extraGames![i])) return
    if (m.cancelled) cancelled++
    else if (m.skipped) skipped++
  })
  const changes = []
  if (active?.ended) {
    const limit = active.ended === 'time' ? 'Zeitlimit' : 'Spiellimit'
    changes.push('Das neue '+limit+' beendet Runde '+t.rounds.length+' sofort.')
  }
  if (skipped) changes.push(skipped === 1 ? '1 verschobenes Spiel wird dauerhaft übersprungen.' : skipped+' verschobene Spiele werden dauerhaft übersprungen.')
  if (cancelled) changes.push(cancelled === 1 ? '1 offenes Spiel wird abgesagt.' : cancelled+' offene Spiele werden abgesagt.')
  return changes.join(' ')
}

export function TournamentEditor({t}:{t:Tournament}) {
  const app = useApp()
  const {busy,save,data} = app
  const [warning,setWarning] = useState('')
  const [registration,setRegistration] = useState(isOpen(t))
  const [playerExtraGames,setPlayerExtraGames] = useState(t.playerExtraGames ?? false)
  const [queue,setQueue] = useState(t.queue || queueDefaults)
  const [classic,setClassic] = useState(t.classic)
  const [range,setRange] = useState<LegacyRange|null>(null)
  const [name,setName] = useState(t.name)
  const [description,setDescription] = useState(t.description || '')
  const [image,setImage] = useState(t.image || '')
  const [loading,setLoading] = useState(false)
  function submit() {
    const manual = queue.mode === 'manual'
    const rounds = !classic && manual ? mergeLegacyRounds(t.rounds, range) : t.rounds
    const settings = manual || t.queue?.mode !== queue.mode ? stoppedQueue(queue) : queue
    const next = {...t,classic,queue:classic?undefined:settings,rounds,registration:classic?.groups?false:registration,
      playerExtraGames:playerExtraGames || undefined,name:name.trim(),description,image}
    const impact = planningWarning(next)
    if (impact !== warning) return setWarning(impact)
    save(replace(data,next),'Turnier aktualisiert')
  }
  const form = <div hidden={!!warning}>
    <label className="field">Turniername<input value={name} onChange={e=>setName(e.target.value)} maxLength={120}/></label>
    {!t.finished && <>
      {!t.rounds.length && <ClassicChoice value={classic} update={setClassic}/>}
      {!classic?.groups && <Registration value={registration} onChange={setRegistration}/>}
      <PlayerExtraGames value={playerExtraGames} onChange={setPlayerExtraGames}/>
      {!classic && <QueueFields q={queue} initial={t.queue}
        locked={!!t.invitation || !!t.queue?.roundId || !!t.queue?.running || t.rounds.some(r=>r.matches.some(outstanding))}
        update={value=>{setQueue(value);if(value.mode==='rolling'||value.challenge)setRange(null)}}/>}
      {!classic && queue.mode==='manual' && !queue.challenge && <>
        {t.queue?.mode==='rolling' && <p className="hint small">Die Automatik stoppt beim Speichern. Die bisherigen Runden und Ergebnisse bleiben erhalten.</p>}
        <LegacyRounds t={t} range={range} onChange={setRange}/>
      </>}
    </>}
    <details className="fold"><summary><ChevronRight size={16}/>Beschreibung & Turnierbild</summary>
      <Artwork {...{name,description,setDescription,image,setImage,loading,onLoading:setLoading}}/>
    </details>
  </div>
  // Escape, the backdrop and the close button also return to the intact form.
  return <AppContext.Provider value={warning ? {...app,close:()=>setWarning('')} : app}>
    <Dialog title={warning ? 'Spielplanung ändern?' : 'Turnier verwalten'} wide={!warning}>
      {form}
      {warning ? <>
        <p className="hint dialog-hint" role="alert">{warning} Bereits eingetragene Ergebnisse bleiben erhalten.</p>
        <Actions label="Zurück"><button className="btn danger" disabled={busy} onClick={submit}>Trotzdem speichern</button></Actions>
      </> : <Actions><button className="btn primary" disabled={!name.trim() || (!classic && !validQueue(queue)) || busy || loading} onClick={submit}>Speichern</button></Actions>}
    </Dialog>
  </AppContext.Provider>
}
