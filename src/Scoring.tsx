import { useState, type ReactNode } from 'react'
import { Check, Globe2, Goal, Percent, TrendingUp, Trophy, Medal } from 'lucide-react'
import { scoringName } from './elo'
import { defaults } from './seed'
import { Actions, Dialog, number, replace, Select, useApp } from './ui'
import type { ScoringMode, Settings, Tournament, TournamentScoring } from './types'
import './scoring.css'

const rules = {
  elo: { icon: TrendingUp, short: 'Stärke der Gegner zählt', tie: 'Gleiche Elo-Werte teilen sich einen Rang.' },
  points: { icon: Medal, short: '3 Punkte je Sieg, sonst 0', tie: 'Bei Punktgleichheit zählen zuerst die Tordifferenz und dann die erzielten Tore.' },
  winRate: { icon: Percent, short: 'Siege geteilt durch Spiele', tie: 'Bei gleicher ungerundeter Siegquote zählen zuerst die Siege und dann die Tordifferenz.' },
  goalDifference: { icon: Goal, short: 'Tore minus Gegentore', tie: 'Bei gleicher Tordifferenz zählen zuerst die Siege und dann die erzielten Tore.' },
}

export function scoringRule(method: ScoringMode) {
  const rule = rules[method]
  return method === 'elo' ? rule.tie : rule.short + '. ' + rule.tie + ' Bei weiterem Gleichstand teilen sich die Spieler den Rang.'
}

const iterations = [100, 500, 1000, 2000]
const weights = { single:'Einzel', mixed:'Einzel gegen Doppel', double:'Doppel' }
const weightKeys = Object.keys(weights) as (keyof typeof weights)[]
const validInteger = (n:number, max:number) => Number.isInteger(n) && n >= 1 && n <= max

// The creation dialog also contains a separate add-player form.
export function validElo(s:Settings) {
  return iterations.includes(s.iterations) && validInteger(s.k,100) && weightKeys.every(key => validInteger(s[key],300))
}

function EloFields({value, update}:{value:Settings, update:(s:Settings)=>void}) {
  const field = (key:'k'|keyof typeof weights) => {
    const max = key === 'k' ? 100 : 300
    return <label className="settings-line">{key === 'k' ? 'K-Faktor' : weights[key]}
      <span><input type="number" inputMode="numeric" min={1} max={max} required value={value[key] || ''}
        onChange={e => update({...value,[key]:Number(e.target.value)})}/>{key !== 'k' && '%'}</span>
    </label>
  }
  return <div className="elo-fields">
    <label className="settings-line">Durchläufe
      <Select label="Durchläufe" value={String(value.iterations)} onChange={n => update({...value, iterations:Number(n)})}>
        {iterations.map(n => <option key={n} value={n}>{number(n)}</option>)}
      </Select>
    </label>
    {field('k')}
    <h3>Gewichtung nach Spielform</h3>
    {weightKeys.map(key => <div key={key}>{field(key)}</div>)}
    {validElo(value) ? <p className="hint small elo-example">Bei gleicher Spielstärke gewinnt oder verliert jeder im Einzel <b>{number(value.k*value.single/200)} Elo</b>, im Doppel <b>{number(value.k*value.double/200)} Elo</b> und im Einzel gegen Doppel <b>{number(value.k*value.mixed/200)} Elo</b>.</p> :
      <p className="hint small" role="alert">Gib ganze Zahlen ein. Der K-Faktor liegt zwischen 1 und 100, die Gewichte zwischen 1 und 300 %.</p>}
    <button className="text-button" type="button" onClick={() => update({...defaults})}>Standardwerte einsetzen</button>
  </div>
}

export function GlobalEloForm({children}:{children?:ReactNode}) {
  const {data,save,busy} = useApp()
  const [values,set] = useState(data.settings)
  return <form onSubmit={e => {e.preventDefault(); save({settings: values}, 'Gesamt-Elo aktualisiert')}}>
    <div className="scoring-context"><Globe2 size={20}/><div><strong>Alle Turniere · Gesamt-Elo</strong>
      <span>Gilt für die ewige Rangliste, Jahreswertungen und Spielerprofile. Bestehende Turniere behalten ihre eigene Wertung.</span>
    </div></div>
    <p className="hint small">Jeder startet mit 1000 Elo. Die App mittelt zufällige Spielreihenfolgen. Ein höherer K-Faktor gibt jedem Ergebnis mehr Gewicht.</p>
    <EloFields value={values} update={set}/>
    {children}
    <Actions><button type="submit" className="btn primary" disabled={busy || !validElo(values)}>Speichern</button></Actions>
  </form>
}

export function ScoringFields({value,update,classic,initialElo}:{
  value:TournamentScoring, update:(s:TournamentScoring)=>void, classic:boolean, initialElo:Settings
}) {
  return <>
    <div className="scoring-methods" role="group" aria-label="Wertung auswählen">
      {(Object.keys(rules) as ScoringMode[]).map(mode => {
        const {icon:Icon,short} = rules[mode]
        const selected = mode === value.mode
        return <button type="button" key={mode} aria-pressed={selected} aria-label={scoringName(mode)}
          onClick={() => { if (!selected) update({mode,elo:validElo(value.elo) ? value.elo : initialElo}) }}>
          <span><Icon size={17}/>{selected && <Check size={17}/>}</span>
          <strong>{scoringName(mode)}</strong><small>{short}</small>
        </button>
      })}
    </div>
    {classic && <p className="hint small">Die persönliche Turnierwertung umfasst Gruppen- und K.-o.-Spiele. Für die Qualifikation zählen weiter drei Punkte pro Gruppensieg. Das Finale entscheidet den Titel.</p>}
    {value.mode === 'elo'
      ? <EloFields value={value.elo} update={elo=>update({mode:'elo',elo})}/>
      : <p className="hint small">{rules[value.mode].tie} Bei weiterem Gleichstand teilen sich die Spieler den Rang.</p>}
  </>
}

export function TournamentScoringEditor({t}:{t:Tournament}) {
  const {data,save,busy} = useApp()
  const [scoring,setScoring] = useState<TournamentScoring>(t.scoring ?? {mode:'elo',elo:data.settings})
  return <Dialog title="Turnierwertung">
    <form onSubmit={e => {e.preventDefault(); save(replace(data,{...t,scoring}), 'Turnierwertung aktualisiert')}}>
      <div className="scoring-context"><Trophy size={20}/><div><strong>Nur für „{t.name}“</strong>
        <span>Alle bisherigen und künftigen Spiele dieses Turniers. Die ewige Rangliste bleibt bei Gesamt-Elo.</span>
      </div></div>
      <ScoringFields value={scoring} update={setScoring} classic={!!t.classic} initialElo={t.scoring?.elo ?? data.settings}/>
      <Actions><button type="submit" className="btn primary" disabled={busy || !validElo(scoring.elo)}>Speichern</button></Actions>
    </form>
  </Dialog>
}
