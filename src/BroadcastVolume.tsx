import { useEffect, useRef, useState } from 'react'
import { RotateCcw, Volume2, VolumeX } from 'lucide-react'

type Level = {id:string, gain:number, peak:number, limited:boolean}

export function BroadcastVolume({url,publisher,visible}:{url:string,publisher?:string,visible:boolean}) {
  const [level,setLevel] = useState<Level>()
  const [draft,setDraft] = useState<number>()
  const [error,setError] = useState('')
  const change = useRef<(value:number)=>void>(()=>{})
  const watching = useRef(visible)
  useEffect(()=>{ watching.current=visible },[visible])

  useEffect(()=>{
    const controller = new AbortController()
    const headers:Record<string,string> = {}
    if (publisher) headers['X-Camera-Key']=publisher
    let timer:number
    let running = false
    let nextWrite = 0
    let stream = ''
    let pending:number|undefined
    // Serialize writes and keep just the latest slider position. A late meter
    // reading must never move the slider while an adjustment is in flight.
    async function sync() {
      if (running || controller.signal.aborted) return
      clearTimeout(timer)
      const gain = pending
      // Coalesce pointer events on quick drags, but never delay muting.
      if (gain && performance.now()<nextWrite) {
        timer=window.setTimeout(sync,nextWrite-performance.now())
        return
      }
      if (gain===undefined && (!watching.current || document.hidden)) {
        timer=window.setTimeout(sync,500)
        return
      }
      pending=undefined
      if (gain!==undefined) nextWrite=performance.now()+75
      running=true
      let delay=400
      try {
        const response = await fetch(url+'/gain',{
          cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3500)]),
          ...(gain===undefined ? {headers} : {
            method:'POST',headers:{...headers,'Content-Type':'application/json'},
            body:JSON.stringify({id:stream,gain}),
          }),
        })
        if (!response.ok) throw new Error()
        const next:Level=await response.json()
        if (controller.signal.aborted) return
        if (next.id!==stream) pending=undefined
        stream=next.id
        setLevel(next)
        setError('')
      } catch {
        if (controller.signal.aborted) return
        pending=undefined
        stream=''
        delay=2000
        setLevel(undefined)
        setError(gain===undefined ? 'Sendelautstärke nicht erreichbar.' : 'Änderung nicht bestätigt. Lautstärke wird erneut geprüft.')
      } finally {
        running=false
        if (!controller.signal.aborted) {
          if (pending===undefined) setDraft(undefined)
          timer=window.setTimeout(sync,pending===undefined ? delay : 0)
        }
      }
    }
    change.current=value=>{
      if (!stream) return
      setDraft(value)
      pending=value
      void sync()
    }
    void sync()
    return ()=>{clearTimeout(timer);controller.abort()}
  },[url,publisher])

  const gain=draft ?? level?.gain ?? 100
  const Icon=gain ? Volume2 : VolumeX
  // Show the quiet end of the meter on a logarithmic scale down to -40 dB.
  const fill=level?.peak ? 100+50*Math.log10(level.peak/100) : 0
  return <div className="broadcast-volume">
    <div className="broadcast-title">
      <Icon aria-hidden="true" size={17}/>
      <strong>Sendelautstärke</strong>
      <output>{level ? gain+' %' : '–'}</output>
      <button type="button" className="icon-btn" aria-label="Auf 100 % zurücksetzen" title="Auf 100 % zurücksetzen"
        disabled={!level || gain===100} onClick={()=>change.current(100)}><RotateCcw size={16}/></button>
    </div>
    <input type="range" min="0" max="400" step="5" aria-label="Sendelautstärke" aria-valuetext={gain+' %'}
      value={gain} disabled={!level} onChange={event=>change.current(event.target.valueAsNumber)}/>
    <div className="broadcast-scale" aria-hidden="true"><span>0 %</span><span>100 %</span><span>400 %</span></div>
    <div className="broadcast-level">
      <span>Pegel</span>
      <div role="meter" aria-label="Ausgangspegel" aria-valuenow={Math.round(fill)} aria-valuemin={0} aria-valuemax={100}>
        <div style={{width:fill+'%'}}/>
      </div>
      {level?.limited && !!gain && <strong>Spitzen begrenzt</strong>}
    </div>
    <p>{error || (!gain ? 'Stumm für alle. Das Mikrofon ist noch eingeschaltet.' :
      'Gilt für alle Zuschauer in Tischkamera und Dashboard.')}</p>
  </div>
}
