import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Point, Timeline } from './eloHistory'

export function EloChart({timeline}:{timeline:Timeline}) {
  const [chart,setChart] = useState<{timeline:Timeline,points:Point[]}>()
  const [selection,setSelection] = useState<number>()
  useEffect(()=>{
    setSelection(undefined)
    const update = (points:Point[])=>setChart({timeline,points})
    let worker:Worker|undefined
    try {
      worker = new Worker(new URL('./eloHistory.worker.ts',import.meta.url),{type:'module'})
      worker.onmessage = ({data}:MessageEvent<Point[]>)=>{update(data);worker?.terminate()}
      worker.onerror = ()=>{update([]);worker?.terminate()}
      worker.postMessage(timeline)
    } catch {update([])}
    return ()=>worker?.terminate()
  },[timeline])
  const points = chart?.timeline===timeline ? chart.points : undefined
  if (!points?.length) return <p className="ps-history-loading" role="status">
    {points ? 'Der Elo-Verlauf konnte nicht geladen werden.' : 'Elo-Verlauf wird berechnet …'}
  </p>
  const end = points.length-1
  const index = Math.min(selection ?? end,end)
  const point = points[index]
  const ratings = points.map(p=>p.rating)
  const floor = Math.floor(Math.min(...ratings,999)/10)*10
  const top = Math.ceil(Math.max(...ratings,1001)/10)*10
  const y = (rating:number)=>80 - 72*(rating-floor)/(top-floor)
  const x = (n:number)=>8 + 304*n/end
  const line = points.map((p,n)=>x(n)+','+y(p.rating)).join(' ')
  const step = !index ? 'Start' : index===end ? 'Aktuell' : 'Nach Spiel '+point.played
  const summary = step+' · '+point.rating+' Elo'
  const delta = timeline.current - points[0].rating
  const sampled = timeline.checkpoints.length>end
  return <section className="ps-chart">
    <div className="ps-heading">
      <h3>Elo-Verlauf</h3>
      <span>{delta>0?'+':''}{delta} seit Start</span>
    </div>
    <div className="ps-plot">
      {[top,floor].map(value=><span key={value} aria-hidden="true" style={{top:y(value)/88*100+'%'}}>{value} Elo</span>)}
      <svg viewBox="0 0 320 88" aria-hidden="true" preserveAspectRatio="none">
        <line x1="0" x2="320" y1={y(1000)} y2={y(1000)} stroke="var(--muted)" strokeDasharray="3 4" opacity=".58"/>
        <polygon points={'8,88 '+line+' 312,88'} fill="currentColor" opacity=".08"/>
        <polyline points={line} fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="2.6"/>
        {points.map((p,n)=><circle key={n} cx={x(n)} cy={y(p.rating)} r={index===n?5.5:3.3}
          fill={index===n?'currentColor':'var(--panel)'} stroke={index===n?'var(--panel)':'currentColor'} strokeWidth="2"/>)}
      </svg>
      <input type="range" min={0} max={end} value={index} aria-label="Zeitpunkt im Elo-Verlauf"
        aria-valuetext={summary} onChange={e=>setSelection(e.currentTarget.valueAsNumber)}/>
    </div>
    <div className="ps-step">
      <button type="button" className="icon-btn" disabled={!index} aria-label="Vorheriger Elo-Stand" onClick={()=>setSelection(index-1)}>
        <ChevronLeft size={17}/>
      </button>
      <output>{summary}</output>
      <button type="button" className="icon-btn" disabled={index===end} aria-label="Nächster Elo-Stand" onClick={()=>setSelection(index+1)}>
        <ChevronRight size={17}/>
      </button>
    </div>
    <details className="ps-info">
      <summary>{sampled ? end+' Messpunkte für '+timeline.checkpoints.length+' Spiele' : 'So entsteht der Verlauf'}</summary>
      Jeder Punkt berücksichtigt die bis dahin gespielten Partien aller Spieler mit der aktuellen Elo-Einstellung.
      Der letzte Punkt zeigt die aktuelle Rangliste. Korrekturen und spätere Spiele der Gegner können die Werte verändern.
      {sampled && ' Bei langen Spielverläufen zeigen wir eine Auswahl mit bis zu zwölf Messpunkten.'}
    </details>
  </section>
}
