import { useState, type ReactNode } from 'react'
import { ArrowLeftRight, Check, Globe2, Goal, Percent, TrendingUp, Trophy, Medal } from 'lucide-react'
import { scoringName } from './elo'
import { encounterDefaults, validEncounterSettings } from './encounters'
import { defaults } from './seed'
import { Actions, Dialog, number, replace, Select, useApp } from './ui'
import type { EncounterSettings, ScoringMode, Settings, Tournament, TournamentScoring } from './types'
import './scoring.css'

const rules = {
  elo: { icon: TrendingUp, short: 'Stärke der Gegner zählt', tie: 'Gleiche Elo-Werte teilen sich einen Rang.' },
  points: { icon: Medal, short: '3 Punkte je Sieg, sonst 0', tie: 'Bei Punktgleichheit zählen zuerst die Tordifferenz und dann die erzielten Tore.' },
  winRate: { icon: Percent, short: 'Siege geteilt durch Spiele', tie: 'Bei gleicher ungerundeter Siegquote zählen zuerst die Siege und dann die Tordifferenz.' },
  goalDifference: { icon: Goal, short: 'Tore minus Gegentore', tie: 'Bei gleicher Tordifferenz zählen zuerst die Siege und dann die erzielten Tore.' },
  encounters: { icon: ArrowLeftRight, short: 'Jede Paarung zählt einmal', tie: 'Bei gleicher Punktzahl teilen sich die Spieler den Rang.' },
}

export function scoringRule(method: ScoringMode) {
  const rule = rules[method]
  return method === 'elo' || method === 'encounters' ? rule.tie : rule.short + '. ' + rule.tie + ' Bei weiterem Gleichstand teilen sich die Spieler den Rang.'
}

const iterations = [100, 500, 1000, 2000]
const weights = { single:'Einzel', mixed:'Einzel gegen Doppel', double:'Doppel' }
const weightKeys = Object.keys(weights) as (keyof typeof weights)[]
const validInteger = (n:number, max:number) => Number.isInteger(n) && n >= 1 && n <= max

// The creation dialog also contains a separate add-player form.
export function validElo(s:Settings) {
  return iterations.includes(s.iterations) && validInteger(s.k,100) && weightKeys.every(key => validInteger(s[key],300))
}

// A tournament gets a copy of the Elo values, never the global method.
export function eloOnly({k,iterations,single,mixed,double}:Settings):Settings {
  return {k,iterations,single,mixed,double}
}

export function validScoring(s:TournamentScoring) {
  return validElo(s.elo) && (s.encounters === undefined || validEncounterSettings(s.encounters))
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

function EncounterFields({value,update}:{value:EncounterSettings,update:(s:EncounterSettings)=>void}) {
  const valid = validEncounterSettings(value)
  const field = (key:'iterations'|'start'|'bonus',label:string) => {
    const runs = key === 'iterations'
    return <label className="settings-line">{label}
      <input type="number" inputMode={runs?'numeric':'decimal'} required min={runs?1:0}
        max={runs?10000:1000000} step={runs?1:'any'} value={Number.isFinite(value[key]) ? value[key] : ''}
        onChange={e=>update({...value,[key]:e.target.valueAsNumber})}/>
    </label>
  }
  const rate = (kind:'single'|'double',goals:number) => {
    const percent = value[kind][goals]
    return <td><label>
      <input type="number" inputMode="decimal" min={0} max={100} step="any" required
        aria-label={weights[kind]+' 5:'+goals} value={Number.isFinite(percent) ? percent : ''}
        onChange={e=>update({...value,[kind]:value[kind].with(goals,e.target.valueAsNumber)})}/>
      <span>%</span>
    </label></td>
  }
  const opening = value.start + value.bonus
  const transfer = opening*value.single[2]/100
  const points = (n:number) => n.toLocaleString('de-DE',{maximumFractionDigits:2})
  return <div className="encounter-fields">
    <p className="hint small">Alle Spiele derselben Paarung ergeben eine Begegnung. Jeder Spieler startet mit den Startpunkten und den Boni für alle seine Begegnungen. Jeder Durchlauf mischt die Reihenfolge neu. Die Tabelle zeigt den Mittelwert.</p>
    {field('iterations','Durchläufe')}
    {field('start','Startpunkte')}
    {field('bonus','Punkte je Begegnung')}
    <h3>Punkteübertrag</h3>
    <p className="hint small">Wer verliert, gibt diesen Anteil des eigenen Punktestands ab. Die Sieger teilen sich die Summe zu gleichen Teilen. Bei Einzel gegen Doppel gelten die Doppelwerte.</p>
    <table className="encounter-rates" aria-label="Punkteübertrag nach Ergebnis">
      <thead><tr><th scope="col">Ergebnis</th><th scope="col">Einzel</th><th scope="col">Doppel</th></tr></thead>
      <tbody>{[0,1,2,3,4].map(goals=><tr key={goals}>
        <th scope="row">5:{goals}</th>{rate('single',goals)}{rate('double',goals)}
      </tr>)}</tbody>
    </table>
    {valid
      ? <p className="hint small encounter-example">Beispiel für eine einzige Begegnung im Einzel<br/>Beide starten mit {points(opening)} Punkten inklusive Bonus. Bei 5:2 erhält der Sieger insgesamt <b>{points(opening+transfer)}</b> Punkte, der Verlierer behält <b>{points(opening-transfer)}</b>.</p>
      : <p className="hint small" role="alert">Wähle 1 bis 10.000 ganze Durchläufe. Punkte sind von 0 bis 1.000.000 möglich, Prozentsätze von 0 bis 100.</p>}
    <button className="text-button" type="button" onClick={()=>update(encounterDefaults)}>Standardwerte einsetzen</button>
  </div>
}

export function GlobalScoringForm({children}:{children?:ReactNode}) {
  const {data,save,busy} = useApp()
  const [values,set] = useState(data.settings)
  const method = values.rankingMethod ?? 'elo'
  function choose(rankingMethod:'elo'|'encounters') {
    if (rankingMethod === method) return
    set({
      ...eloOnly(validElo(values) ? values : data.settings),
      rankingMethod,
      encounters:validEncounterSettings(values.encounters) ? values.encounters : data.settings.encounters ?? encounterDefaults,
    })
  }
  const valid = validElo(values) && validEncounterSettings(values.encounters ?? encounterDefaults)
  return <form onSubmit={e => {e.preventDefault(); if (valid) save({settings:values}, 'Gesamtwertung aktualisiert')}}>
    <div className="scoring-context"><Globe2 size={20}/><div><strong>Ewige Rangliste und Jahreswertungen</strong>
      <span>Die Auswahl gilt für alle Spieler. Jedes Turnier behält seine eigene Wertung.</span>
    </div></div>
    <div className="segmented global-scoring" role="group" aria-label="Wertung auswählen">
      {(['elo','encounters'] as const).map(mode=><button type="button" key={mode}
        aria-pressed={mode===method} onClick={()=>choose(mode)}>{scoringName(mode)}</button>)}
    </div>
    {method === 'encounters'
      ? <EncounterFields value={values.encounters ?? encounterDefaults} update={encounters=>set({...values,encounters})}/>
      : <>
        <p className="hint small">Jeder startet mit 1000 Elo. Die App mittelt zufällige Spielreihenfolgen. Ein höherer K-Faktor gibt jedem Ergebnis mehr Gewicht.</p>
        <EloFields value={values} update={elo=>set({...values,...eloOnly(elo)})}/>
      </>}
    {children}
    <Actions><button type="submit" className="btn primary" disabled={busy || !valid}>Speichern</button></Actions>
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
          onClick={() => { if (!selected) update({
            mode,
            elo:eloOnly(validElo(value.elo) ? value.elo : initialElo),
            encounters:validEncounterSettings(value.encounters) ? value.encounters : mode==='encounters' ? encounterDefaults : undefined,
          }) }}>
          <span><Icon size={17}/>{selected && <Check size={17}/>}</span>
          <strong>{scoringName(mode)}</strong><small>{short}</small>
        </button>
      })}
    </div>
    {classic && <p className="hint small">Die persönliche Turnierwertung umfasst Gruppen- und K.-o.-Spiele. Für die Qualifikation zählen weiter drei Punkte pro Gruppensieg. Das Finale entscheidet den Titel.</p>}
    {value.mode === 'elo'
      ? <EloFields value={value.elo} update={elo=>update({...value,elo})}/>
      : value.mode === 'encounters'
      ? <EncounterFields value={value.encounters ?? encounterDefaults} update={encounters=>update({...value,encounters})}/>
      : <p className="hint small">{rules[value.mode].tie} Bei weiterem Gleichstand teilen sich die Spieler den Rang.</p>}
  </>
}

export function TournamentScoringEditor({t}:{t:Tournament}) {
  const {data,save,busy} = useApp()
  const [scoring,setScoring] = useState<TournamentScoring>(()=>t.scoring ?? {mode:'elo',elo:eloOnly(data.settings)})
  return <Dialog title="Turnierwertung">
    <form onSubmit={e => {e.preventDefault(); if (validScoring(scoring)) save(replace(data,{...t,scoring}), 'Turnierwertung aktualisiert')}}>
      <div className="scoring-context"><Trophy size={20}/><div><strong>Nur für „{t.name}“</strong>
        <span>Gilt für alle bisherigen und künftigen Spiele dieses Turniers. Die ewige Rangliste hat eigene Einstellungen.</span>
      </div></div>
      <ScoringFields value={scoring} update={setScoring} classic={!!t.classic} initialElo={t.scoring?.elo ?? data.settings}/>
      <Actions><button type="submit" className="btn primary" disabled={busy || !validScoring(scoring)}>Speichern</button></Actions>
    </form>
  </Dialog>
}
