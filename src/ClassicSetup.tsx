import { useState } from 'react'
import { ArrowLeftRight, Play, Shuffle } from 'lucide-react'
import { nextFixtures } from './classic'
import { today } from './seed'
import type { Classic, Tournament } from './types'
import { Actions, Dialog, Person, replace, Select, Selector, uid, useApp } from './ui'
import './classic.css'

export const classicFormats = { single:'Einzel', double:'Feste Doppel', mixed:'Einzel & Doppel' }

function NumberField({label,min,max,value,change}:{label:string,min:number,max:number,value:number,change:(n:number)=>void}) {
  return <label className="field">{label}
    <Select label={label} value={String(value)} onChange={v=>change(Number(v))}>
      {Array.from({length:max-min+1},(_,i)=><option key={i}>{min+i}</option>)}
    </Select>
  </label>
}

function minimumSides(c:Classic) {
  return c.groupCount * Math.max(2,c.qualifiers)
}

function ClassicFields({value:c,update}:{value:Classic,update:(value:Classic)=>void}) {
  const count = c.groupCount * c.qualifiers
  const byes = 2 ** Math.ceil(Math.log2(count)) - count
  return <>
    <div className="classic-fields">
      <label className="field">Spielform
        <Select label="Spielform" value={c.format} onChange={v=>update({...c,format:v as Classic['format']})}>
          {Object.entries(classicFormats).map(([v,name])=><option key={v} value={v}>{name}</option>)}
        </Select>
      </label>
      <NumberField label="Gruppen" min={1} max={16} value={c.groupCount} change={groupCount=>{
        const qualifiers = Math.max(groupCount===1?2:1,Math.min(c.qualifiers,Math.floor(64/groupCount)))
        update({...c,groupCount,qualifiers})
      }}/>
      <NumberField label="Weiter pro Gruppe" min={c.groupCount===1?2:1} max={Math.min(8,Math.floor(64/c.groupCount))} value={c.qualifiers} change={qualifiers=>update({...c,qualifiers})}/>
    </div>
    <p className="hint small">Jeder gegen jeden in der Gruppe. {count} {c.format==='single'?'Spieler':'Teams'} erreichen die Playoffs{byes ? ' ('+byes+(byes===1?' Freilos':' Freilose')+')' : ''}. Die Besetzung bleibt bis zum Finale gleich.</p>
  </>
}

export function ClassicChoice({value,update}:{value?:Classic,update:(value:Classic|undefined)=>void}) {
  return <div className="classic-choice">
    <div className="choices" role="radiogroup" aria-label="Turniermodus">
      <Selector selected={!value} label="Freies Spiel" onClick={()=>update(undefined)}/>
      <Selector selected={!!value} label="Gruppen & Playoffs" onClick={()=>update(value ?? {format:'single',groupCount:2,qualifiers:2})}/>
    </div>
    {value && <>
      <ClassicFields value={value} update={update}/>
      <p className="hint small">Zur Auslosung brauchst du mindestens {minimumSides(value)*(value.format==='double'?2:1)} Spieler. Du kannst vorher weitere aufnehmen.</p>
    </>}
  </div>
}

function shuffle(ids:string[]) {
  const shuffled = [...ids]
  for(let i=shuffled.length-1;i>0;i--) {
    const j = Math.floor(Math.random()*(i+1))
    ;[shuffled[i],shuffled[j]] = [shuffled[j],shuffled[i]]
  }
  return shuffled
}

export function startClassicPhase(t:Tournament):Tournament {
  const matches = nextFixtures(t).map(({a,b})=>({id:uid(),a,b,score:null}))
  const round = {id:uid(),date:t.kind==='day'?t.date:today(),sequential:!t.rounds.length,matches}
  return {...t,registration:false,rounds:[...t.rounds,round]}
}

export function GroupDraw({t}:{t:Tournament}) {
  const {data,save,busy} = useApp()
  const [settings,setSettings] = useState(t.classic!)
  const [order,setOrder] = useState(()=>shuffle(t.players))
  const [selected,setSelected] = useState('')
  const [pairs,setPairs] = useState<number>()
  const minimum = minimumSides(settings)
  const n = order.length
  const maxPairs = Math.max(0,Math.min(Math.floor(n/2),n-minimum))
  const doubles = settings.format==='double' ? Math.floor(n/2) : settings.format==='single' ? 0 : Math.min(pairs ?? maxPairs,maxPairs)
  const groups = Array.from({length:settings.groupCount},():string[][]=>[])
  for (let i=0, start=0; i<n-doubles; i++) {
    const size = i<doubles ? 2 : 1
    groups[i%groups.length].push(order.slice(start,start+size))
    start += size
  }
  const gameCount = groups.reduce((sum,g)=>sum+g.length*(g.length-1)/2,0)
  const required = minimum * (settings.format==='double'?2:1)
  const error = n < required ? 'Für diese Auswahl brauchst du mindestens '+required+' Spieler. Ändere die Einstellungen oder füge Spieler hinzu.'
    : settings.format==='double' && n%2 ? 'Für feste Doppel brauchst du eine gerade Spielerzahl.'
    : gameCount>4096 ? 'Maximal 4.096 Gruppenspiele sind möglich. Wähle mehr Gruppen oder weniger Spieler.' : ''
  function swap(id:string) {
    if(!selected) return setSelected(id)
    setOrder(order.map(p=>p===selected?id:p===id?selected:p))
    setSelected('')
  }
  function start() {
    const drawn = startClassicPhase({...t,classic:{...settings,groups}})
    save(replace(data,drawn),'Gruppenphase gestartet')
  }
  return <Dialog wide title="Gruppen auslosen" hint={t.name+' · '+n+' Spieler'}>
    <ClassicFields value={settings} update={value=>{setSettings(value);setSelected('')}}/>
    {settings.format==='mixed' && <NumberField label="Anzahl Doppel" min={0} max={maxPairs} value={doubles} change={setPairs}/>}
    {error ? <p className="alert">{error}</p> : <>
      <div className="draw-heading">
        <strong>{gameCount} {gameCount===1?'Gruppenspiel':'Gruppenspiele'}</strong>
        <button className="text-button" onClick={()=>{setOrder(shuffle(order));setSelected('')}}><Shuffle size={16}/>Neu mischen</button>
      </div>
      <p className="hint small swap-hint"><ArrowLeftRight size={16}/>{selected?'Wähle jetzt den zweiten Spieler zum Tauschen.':'Tippe zwei Spieler an, um ihre Plätze zu tauschen.'}</p>
      <div className="group-preview">
        {groups.map((group,i)=><div key={i}>
          <h3>Gruppe {String.fromCharCode(65+i)}</h3>
          {group.map((side,j)=><div className="preview-side" key={j}>
            {side.map(id=><button key={id} aria-pressed={selected===id} onClick={()=>swap(id)}>
              <Person id={id} size={26}/>
            </button>)}
          </div>)}
        </div>)}
      </div>
      <p className="hint small">Mit dem Start schließt die Anmeldung. Auch pausierte Spieler sind im Spielplan. Ihre Partien warten, bis sie wieder mitspielen.</p>
    </>}
    <Actions><button className="btn primary" disabled={busy || !!error} onClick={start}><Play size={16}/>Gruppenphase starten</button></Actions>
  </Dialog>
}
