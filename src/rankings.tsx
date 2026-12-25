import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, ChevronRight, Expand, Info, SlidersHorizontal, Trash2, Database, Globe2, Trophy } from 'lucide-react'
import { Approvals, Logout } from './account'
import { AdminQrButton } from './AdminQr'
import { BackupEditor } from './backup'
import { UpdatePanel } from './UpdatePanel'
import { BrandingEditor } from './BrandingEditor'
import { Dialog, Empty, games, number, RankingTable, Select, useApp } from './ui'
import { rankings, scoringName } from './elo'
import { useRatingMotion } from './EloMotion'
import { demoId, realTournaments, today } from './seed'
import { RemoveDemo } from './players'
import { GlobalEloForm, scoringRule, TournamentScoringEditor } from './Scoring'
import type { RankingMode, Tournament } from './types'

export function SettingsEditor() {
  const {data,show,session,branding} = useApp()
  return <Dialog title="Einstellungen">
    <Approvals/>
    <button className="branding-settings" aria-label="Seitentitel & Symbol" aria-haspopup="dialog" onClick={()=>show(<BrandingEditor/>)}>
      <img src={branding.icon || '/mark.svg'} alt="" width="34" height="34"/>
      <span>Seitentitel &amp; Symbol<small>{branding.title}</small></span><ChevronRight size={18}/>
    </button>
    {session.admin && !session.playerId && <><AdminQrButton/><UpdatePanel/></>}
    <h3>Elo-Berechnung</h3>
    <GlobalEloForm>
      <div className="demo-settings">
        <Logout/>
        <button type="button" className="text-button" onClick={() => show(<BackupEditor/>)}><Database size={16}/>Datensicherung</button>
        {data.tournaments.some(t => t.id === demoId) && <button type="button" className="text-button delete" onClick={() => show(<RemoveDemo/>)}><Trash2 size={16}/>Beispieldaten entfernen</button>}
      </div>
    </GlobalEloForm>
  </Dialog>
}

function useTournamentRows(t?:Tournament) {
  const {data} = useApp()
  const method = t?.scoring?.mode ?? 'elo'
  const settings = t?.scoring?.elo ?? data.settings
  const rows = useMemo(() => t ? rankings(games(t),settings,'all',t.players,method) : [],[t,settings,method])
  return {method,rows}
}

export function EnlargedTable({id}: {id:string}) {
  const {data} = useApp()
  const t = data.tournaments.find(t => t.id === id)
  const {rows,method} = useTournamentRows(t)
  if (!t) return <Dialog title="Turnier entfernt"><p className="hint">Dieses Turnier wurde auf einem anderen Gerät gelöscht.</p></Dialog>
  return <Dialog title={t.name} hint={scoringName(method) + " · Sp. = Spiele · S = Siege · N = Niederlagen · Diff. = Tordifferenz"} wide><RankingTable rows={rows} method={method} tournamentId={t.id} expanded/></Dialog>
}

export function LiveTable({t}: {t:Tournament}) {
  const {show} = useApp()
  const {rows,method} = useTournamentRows(t)
  return <aside className="panel live">
    <div className="live-head">
      <div><h2><ChartNoAxesColumn size={22} strokeWidth={2.8}/>{t.finished ? 'Abschlusstabelle' : 'Live-Tabelle'}</h2>
        {method !== 'elo' && <span className="rank-method">{scoringName(method)}</span>}</div>
      <button className="icon-btn" aria-label="Tabelle vergrößern" onClick={() => show(<EnlargedTable id={t.id}/>)}>
        <Expand size={18}/>
      </button>
    </div>
    <RankingTable rows={rows} method={method} tournamentId={t.id}/>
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
  // Keep the displayed period and the results in sync after a remote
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
  const method = selected?.scoring?.mode ?? 'elo'
  const settings = selected?.scoring?.elo ?? data.settings
  const rows = useMemo(() => rankings(matches,settings,mode,mode === 'all' && selected && !year ? selected.players : [],method), [matches,settings,mode,selected,year,method])
  const view = useMemo(()=>method==='elo' ? {
    scope:JSON.stringify([scope,year,until,mode,settings]),matches,settings,rows,
  } : undefined,[scope,year,until,mode,settings,method,matches,rows])
  const motion = useRatingMotion(view,data.version)
  return <>
    <div className="page-title"><h1>Ranglisten</h1></div>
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
      <div className="rank-scope">
        <div>
          {selected ? <Trophy size={18}/> : <Globe2 size={18}/>}
          <strong>{selected ? selected.name : year ? 'Jahresrangliste ' + year : 'Ewige Rangliste'}</strong>
          <span className="rank-method">{scoringName(method)}</span>
        </div>
        {session.admin && <button className="btn outline" onClick={() => show(selected
          ? <TournamentScoringEditor t={selected}/>
          : <Dialog title="Gesamt-Elo"><GlobalEloForm/></Dialog>)}>
          <SlidersHorizontal size={16}/>{selected ? 'Turnierwertung' : 'Gesamt-Elo'}
        </button>}
      </div>
      {rows.length ? <RankingTable rows={rows} expanded method={method} tournamentId={selected?.id} changes={motion?.changes} filter={{mode,year,until}}/> : <Empty title="Keine Ergebnisse" text="Für diese Auswahl gibt es bisher keine gewerteten Spiele."/>}
      <div className="rank-foot"><Info size={16}/>Sp. = Spiele · S = Siege · N = Niederlagen · Diff. = Tordifferenz</div>
    </div>
    <div className="ranking-note">
      <h3>So entsteht die Rangliste</h3>
      {!selected && data.tournaments.some(t => t.id === demoId) && <p className="hint">Das Beispielturnier ist aus der Gesamtwertung ausgenommen. Du kannst es über den Turnierfilter separat auswählen.</p>}
      <p className="hint">{mode === 'all' ? 'Alle drei Spielformen zählen für jeden Beteiligten.' : mode === 'single' ? 'Im Einzel zählen alle Spiele, in denen eine Person allein angetreten ist, auch gegen ein Doppel.' : 'Im Doppel zählen alle Spiele zu zweit, auch gegen eine Einzelperson.'}</p>
      {selected && <p className="hint">Diese Wertung gilt nur für „{selected.name}“. {selected.id === demoId ? 'Das Beispielturnier ist aus dem Gesamt-Elo ausgenommen.' : 'Unabhängig von der Turnierwertung fließen die Ergebnisse auch ins Gesamt-Elo ein.'}{selected.classic && ' Die Gruppenplatzierung und das Finale entscheiden über den Turnierverlauf.'}</p>}
      {method === 'elo' ? <>
        <p className="hint">Jeder startet mit 1000 Elo. Die Tabelle zeigt das gerundete Mittel aus {number(settings.iterations)} Durchläufen. {scoringRule(method)}</p>
        <p className="hint">Gewichte für Einzel {settings.single} %, Einzel gegen Doppel {settings.mixed} %, Doppel {settings.double} % · K-Faktor {settings.k}</p>
      </> : <p className="hint">{scoringRule(method)}</p>}
    </div>
  </>
}
