import { useEffect, useState } from 'react'
import { ChevronRight, ImagePlus, Sparkles, X } from 'lucide-react'
import type { QueueSettings, Tournament } from './types'
import { queueDefaults, stoppedQueue } from './schedule'
import { ClassicChoice } from './ClassicSetup'
import { LegacyRounds } from './LegacyRounds'
import { mergeLegacyRounds, type LegacyRange } from './legacy'
import { isOpen } from './policy'
import { Actions, Dialog, replace, Select, useApp } from './ui'

export const formats = { auto:'Automatisch', single:'Einzel', mixed:'Einzel gegen Doppel', double:'Doppel' }
export const strategies = {throughput:'Möglichst viele Spieler einsetzen', balanced:'Anzahl der Einsätze ausgleichen'}
export const minimum = {auto:2,single:2,mixed:3,double:4}
export function QueueFields({q,update}: {q:QueueSettings,update:(value:QueueSettings)=>void}) {
  const change = (patch:Partial<QueueSettings>) => update({...q,...patch})
  const numberField = (field:'window'|'minutes'|'limit',label:string,max:number) => <label className="field">{label}
    <input type="number" inputMode="numeric" min={field==='window'?1:0} max={max} value={Number.isNaN(q[field])?'':q[field]} onChange={e=>change({[field]:e.target.valueAsNumber})}/>
  </label>
  return <div className="queue-fields">
    <label className="field">Spielplanung
      <Select label="Spielplanung" value={q.mode} onChange={s=>change({mode:s as QueueSettings['mode']})}>
        <option value="manual">Runden manuell starten</option><option value="rolling">Fortlaufende Warteschlange</option>
      </Select>
    </label>
    <div className="plan-options">
      <label className="field">Strategie
        <Select label="Strategie" value={q.strategy} onChange={s=>change({strategy:s as QueueSettings['strategy']})}>
          {Object.entries(strategies).map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </Select>
      </label>
      <label className="field">Spielform
        <Select label="Standard-Spielform" value={q.format} onChange={s=>change({format:s as QueueSettings['format']})}>
          {Object.entries(formats).map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </Select>
      </label>
    </div>
    <label className="field">Bei einer Spielerpause
      <Select label="Bei einer Spielerpause" value={q.pause} onChange={s=>change({pause:s as QueueSettings['pause']})}>
        <option value="postpone">Spiele bis zur Rückkehr verschieben</option>
        <option value="skip">Offene Spiele dauerhaft überspringen</option>
      </Select>
    </label>
    {q.mode === 'rolling' && <>
      <div className="limit-fields">
        {numberField('window','Vorschau',50)}{numberField('limit','Spiellimit',100000)}{numberField('minutes','Minuten',525600)}
      </div>
      <p className="hint small">Die Vorschau hält 1–50 Spiele bereit. Das Spiellimit gilt für das Turnier, die Minuten für die jeweilige Runde ohne Pausen. 0 bedeutet unbegrenzt. Beim Erreichen eines Limits endet die Runde und alle ausstehenden Spiele der Runde werden abgesagt.</p>
    </>}
  </div>
}

export const validQueue = (q:QueueSettings) => [q.window,q.limit,q.minutes].every(Number.isInteger) && q.window>=1 && q.window<=50 && q.limit>=0 && q.limit<=100000 && q.minutes>=0 && q.minutes<=525600

export function Registration({value,onChange}:{value:boolean,onChange:(on:boolean)=>void}) {
  return <label className="switch-line"><span>Anmeldung öffnen<small>Spieler können sich selbst eintragen.</small></span><input type="checkbox" role="switch" aria-label="Anmeldung öffnen" checked={value} onChange={e=>onChange(e.target.checked)}/></label>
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
      <label className="btn outline"><ImagePlus size={16}/>Foto hochladen<input hidden disabled={loading} type="file" aria-label="Turnierbild hochladen" accept="image/*" onChange={e=>{
        if(e.target.files?.[0])load(e.target.files[0])
        e.target.value=''
      }}/></label>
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

export function TournamentEditor({t}:{t:Tournament}) {
  const {busy,save,data} = useApp()
  const [registration,setRegistration] = useState(isOpen(t))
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
    save(replace(data,{...t,classic,queue:classic?undefined:settings,rounds,registration:classic?.groups?false:registration,name:name.trim(),description,image}),'Turnier aktualisiert')
  }
  return <Dialog title="Turnier verwalten" wide>
    <label className="field">Turniername<input value={name} onChange={e=>setName(e.target.value)} maxLength={120}/></label>
    {!t.finished && !classic?.groups && <>
      {!t.rounds.length && <ClassicChoice value={classic} update={setClassic}/>}
      <Registration value={registration} onChange={setRegistration}/>
      {!classic && <QueueFields q={queue} update={value=>{setQueue(value);if(value.mode==='rolling')setRange(null)}}/>}
      {!classic && queue.mode==='manual' && <>
        {t.queue?.mode==='rolling' && <p className="hint small">Die Automatik stoppt beim Speichern. Jede gestartete Runde bleibt mit ihren Ergebnissen und offenen Spielen erhalten.</p>}
        <LegacyRounds t={t} range={range} onChange={setRange}/>
      </>}
    </>}
    <details className="fold"><summary><ChevronRight size={16}/>Beschreibung & Turnierbild</summary>
      <Artwork {...{name,description,setDescription,image,setImage,loading,onLoading:setLoading}}/>
    </details>
    <Actions><button className="btn primary" disabled={!name.trim() || (!classic && !validQueue(queue)) || busy || loading} onClick={submit}>Speichern</button></Actions>
  </Dialog>
}
