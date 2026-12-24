import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, Expand, Info, SlidersHorizontal, Trash2, Database } from 'lucide-react'
import { Approvals, Logout } from './account'
import { BackupEditor } from './backup'
import { UpdatePanel } from './UpdatePanel'
import { Actions, Dialog, Empty, games, number, RankingTable, Select, useApp } from './ui'
import { rankings } from './elo'
import { defaults, demoId, realTournaments, today } from './seed'
import { RemoveDemo } from './players'
import type { RankingMode, Settings, Tournament } from './types'

export function SettingsEditor() {
  const {data, save, busy, show, session} = useApp()
  const [values,set] = useState(data.settings)
  const field = (key:keyof Settings, label:string, max=300) => <label className="settings-line">{label}
    <span><input type="number" min={1} max={max} required value={values[key] || ''} onChange={e => set({...values,[key]:Number(e.target.value)})}/>{max === 300 && '%'}</span>
  </label>
  return <Dialog title="Einstellungen">
    <Approvals/>
    {session.admin && !session.playerId && <UpdatePanel/>}
    <form onSubmit={e => {e.preventDefault(); save({settings: values}, 'Elo-Wertung aktualisiert')}}>
      <h3>Elo-Berechnung</h3>
      <p className="hint">Jeder startet mit 1000 Punkten. Die App wertet alle Ergebnisse in zufälligen Reihenfolgen und bildet den Mittelwert. Das Team-Elo ist der Mittelwert seiner Spieler.</p>
      <label className="settings-line">Durchläufe
        <Select label="Durchläufe" value={String(values.iterations)} onChange={n => set({...values, iterations:Number(n)})}>
          {[100,500,1000,2000].map(n => <option key={n} value={n}>{number(n)}</option>)}
        </Select>
      </label>
      {field('k','K-Faktor',100)}
      <p className="hint small">Der K-Faktor bestimmt, wie stark sich das Elo je Spiel ändern kann. Bei gleicher Spielstärke beträgt die Änderung die Hälfte des K-Faktors, multipliziert mit der Gewichtung.</p>
      <h3>Gewichtung nach Spielform</h3>
      {field('single','Einzel')}
      {field('mixed','Einzel gegen Doppel')}
      {field('double','Doppel')}
      <p className="hint small">1 bis 300 % pro Spielform. Änderungen gelten rückwirkend für alle Ranglisten und Geräte.</p>
      <button className="text-button" type="button" onClick={() => set({...defaults})}>Standardwerte einsetzen</button>
      <div className="demo-settings">
        <Logout/>
        <button type="button" className="text-button" onClick={() => show(<BackupEditor/>)}><Database size={16}/>Datensicherung</button>
        {data.tournaments.some(t => t.id === demoId) && <button type="button" className="text-button delete" onClick={() => show(<RemoveDemo/>)}><Trash2 size={16}/>Beispieldaten entfernen</button>}
      </div>
      <Actions><button type="submit" className="btn primary" disabled={busy}>Speichern</button></Actions>
    </form>
  </Dialog>
}

export function EnlargedTable({id}: {id:string}) {
  const {data} = useApp()
  const t = data.tournaments.find(t => t.id === id)
  const rows = useMemo(() => t ? rankings(games(t),data.settings,'all',t.players) : [],[t,data.settings])
  if (!t) return <Dialog title="Turnier entfernt"><p className="hint">Dieses Turnier wurde auf einem anderen Gerät gelöscht.</p></Dialog>
  return <Dialog title={t.name} hint="Sp. = Spiele · S = Siege · N = Niederlagen · Diff. = Tordifferenz" wide><RankingTable rows={rows} expanded/></Dialog>
}

export function LiveTable({t}: {t:Tournament}) {
  const {data,show} = useApp()
  const rows = useMemo(() => rankings(games(t),data.settings,'all',t.players),[t,data.settings])
  return <aside className="panel live">
    <div className="live-head">
      <h2><ChartNoAxesColumn size={22} strokeWidth={2.8}/>{t.finished ? 'Abschlusstabelle' : 'Live-Tabelle'}</h2>
      <button className="icon-btn" aria-label="Tabelle vergrößern" onClick={() => show(<EnlargedTable id={t.id}/>)}>
        <Expand size={18}/>
      </button>
    </div>
    <RankingTable rows={rows}/>
    <a className="table-link" href={'#ranglisten/' + t.id}>Zur Rangliste <ArrowUpRight size={16}/></a>
  </aside>
}

const modes = { all:'Gesamt', single:'Einzel', double:'Doppel' }
export function Rankings({tournamentId = ''}: {tournamentId?:string}) {
  const {data,show,session} = useApp()
  const [mode,setMode] = useState<RankingMode>('all')
  const selected = data.tournaments.find(t => t.id === tournamentId)
  const rounds = useMemo(() => (selected ? [selected] : realTournaments(data.tournaments)).flatMap(t => t.rounds), [data.tournaments,selected])
  const availableYears = [...new Set([today().slice(0,4),...rounds.map(r => r.date.slice(0,4))])].sort().reverse()
  // Keep the displayed period and the Elo input in sync after a remote
  // deletion or history navigation, including when a whole year disappears.
  const scope = selected?.id ?? ''
  const [period,setPeriod] = useState({scope, year:'', until:12})
  const year = period.scope===scope && availableYears.includes(period.year) ? period.year : ''
  const until = year ? period.until : 12
  useEffect(()=>{
    if (period.scope!==scope || period.year!==year) setPeriod({scope,year:'',until:12})
  },[period,scope,year])
  useEffect(()=>{
    if (tournamentId && !selected) location.replace('#ranglisten')
  },[tournamentId,selected])
  const matches = useMemo(() => rounds.filter(r => !year || (r.date.startsWith(year) && Number(r.date.slice(5,7)) <= until)).flatMap(r => r.matches), [rounds,year,until])
  const rows = useMemo(() => rankings(matches,data.settings,mode,mode === 'all' && selected && !year ? selected.players : []), [matches,data.settings,mode,selected,year])
  return <>
    <div className="page-title"><h1>Ranglisten</h1>{session.admin && <button className="btn outline" onClick={() => show(<SettingsEditor/>)}><SlidersHorizontal size={17}/>Elo-Einstellungen</button>}</div>
    <div className="panel ranking-panel">
      <div className="filters">
        <div className="segmented">{(Object.keys(modes) as RankingMode[]).map(key => <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>{modes[key]}</button>)}</div>
        <Select label="Turnier filtern" value={scope} onChange={id => {
          location.hash = '#ranglisten' + (id ? '/' + id : '')
        }}><option value="">Alle Turniere</option>
          {data.tournaments.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select label="Jahr" value={year} onChange={value => setPeriod({scope,year:value,until:12})}>
          <option value="">Alle Jahre</option>{availableYears.map(y => <option key={y}>{y}</option>)}
        </Select>
        {year && <Select label="Jahresverlauf" value={String(until)} onChange={v => setPeriod({scope,year,until:+v})}>
          {Array.from({length:12},(_,i) => <option key={i} value={i+1}>Bis {new Date(2024,i,1).toLocaleDateString('de-DE',{month:'long'})}</option>)}
        </Select>}
      </div>
      {rows.length ? <RankingTable rows={rows} expanded/> : <Empty title="Keine Ergebnisse" text="Für diese Auswahl gibt es bisher keine gewerteten Spiele."/>}
      <div className="rank-foot"><Info size={16}/>Sp. = Spiele · S = Siege · N = Niederlagen · Diff. = Tordifferenz</div>
    </div>
    <div className="ranking-note">
      <h3>So entsteht die Rangliste</h3>
      {!selected && data.tournaments.some(t => t.id === demoId) && <p className="hint">Das Beispielturnier ist aus der Gesamtwertung ausgenommen. Du kannst es über den Turnierfilter separat auswählen.</p>}
      <p className="hint">{mode === 'all' ? 'Alle drei Spielformen zählen für jeden Beteiligten.' : mode === 'single' ? 'Im Einzel zählen alle Spiele, in denen eine Person allein angetreten ist, auch gegen ein Doppel.' : 'Im Doppel zählen alle Spiele zu zweit, auch gegen eine Einzelperson.'} Für die gewählte Auswahl startet jeder mit 1000 Elo. Die Tabelle zeigt das gerundete Mittel aus {number(data.settings.iterations)} Durchläufen. Punktegleichheit ergibt denselben Rang.</p>
      <p className="hint">Gewichte für Einzel {data.settings.single} %, Einzel gegen Doppel {data.settings.mixed} %, Doppel {data.settings.double} % · K-Faktor {data.settings.k}</p>
    </div>
  </>
}
