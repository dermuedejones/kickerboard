import { gameRounds } from './schedule'
import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, ChartNoAxesColumn, ChevronRight, Expand, Info, SlidersHorizontal, Trash2, Database, Globe2, Swords, Trophy } from 'lucide-react'
import { Approvals, Logout } from './account'
import { AdminQrButton } from './AdminQr'
import { NetworkSettingsButton } from './NetworkSettings'
import { TelegramButton } from './Telegram'
import { BackupEditor } from './backup'
import { UpdatePanel } from './UpdatePanel'
import { BrandingEditor } from './BrandingEditor'
import { Dialog, Empty, games, number, RankingTable, Select, useApp } from './ui'
import { rankings, scoringFor, scoringName } from './elo'
import { EncounterList } from './EncounterList'
import { PrintButton } from './PrintButton'
import { canPrint } from './permissions'
import { noFilter } from './playerStats'
import { useRatingMotion } from './EloMotion'
import { demoId, realTournaments, today } from './seed'
import { RemoveDemo } from './players'
import { GlobalScoringForm, scoringRule, TournamentScoringEditor } from './Scoring'
import type { RankingMode, Tournament } from './types'

export function SettingsEditor() {
  const {data,show,session,branding} = useApp()
  return <Dialog title="Einstellungen">
    <Approvals/>
    <button className="branding-settings" aria-label="Seitentitel & Symbol" aria-haspopup="dialog" onClick={()=>show(<BrandingEditor/>)}>
      <img src={branding.icon || '/mark.svg'} alt="" width="34" height="34"/>
      <span>Seitentitel &amp; Symbol<small>{branding.title}</small></span><ChevronRight size={18}/>
    </button>
    {session.admin && !session.playerId && <>
      <AdminQrButton/>
      <NetworkSettingsButton/>
      <TelegramButton back={()=>show(<SettingsEditor/>)}/>
      <UpdatePanel/>
    </>}
    <h3>Gesamtwertung</h3>
    <GlobalScoringForm>
      <div className="demo-settings">
        <Logout/>
        <button type="button" className="text-button" onClick={() => show(<BackupEditor/>)}><Database size={16}/>Datensicherung</button>
        {data.tournaments.some(t => t.id === demoId) && <button type="button" className="text-button delete" onClick={() => show(<RemoveDemo/>)}><Trash2 size={16}/>Beispieldaten entfernen</button>}
      </div>
    </GlobalScoringForm>
  </Dialog>
}

function useTournamentRows(t?:Tournament) {
  const {data} = useApp()
  const {method,settings,encounters} = scoringFor(data.settings,t)
  const rows = useMemo(() => t ? rankings(games(t),settings,'all',t.players,method,data.players,encounters) : [],[t,settings,method,data.players,encounters])
  return {method,rows}
}

const legend = (byEncounter:boolean) => (byEncounter ? 'Beg. = Begegnungen' : 'Sp. = Spiele') + ' · S = Siege · N = Niederlagen · Diff. = Tordifferenz'

export function EnlargedTable({id}: {id:string}) {
  const {data} = useApp()
  const t = data.tournaments.find(t => t.id === id)
  const {rows,method} = useTournamentRows(t)
  if (!t) return <Dialog title="Turnier entfernt"><p className="hint">Dieses Turnier wurde auf einem anderen Gerät gelöscht.</p></Dialog>
  return <Dialog title={t.name} wide>
    <div className="hint dialog-hint ranking-legend">
      {scoringName(method) + ' · ' + legend(method==='encounters')}
      {!!rows.length && <PrintButton job={{kind:'ranking',rows,method,tournamentId:t.id,filter:noFilter}} compact/>}
    </div>
    <RankingTable rows={rows} method={method} tournamentId={t.id} expanded/>
  </Dialog>
}

export function LiveTable({t}: {t:Tournament}) {
  const {show} = useApp()
  const {rows,method} = useTournamentRows(t)
  return <aside className="panel live">
    <div className="live-head">
      <div><h2><ChartNoAxesColumn size={22} strokeWidth={2.8}/>{t.finished ? 'Abschlusstabelle' : 'Live-Tabelle'}</h2>
        {method !== 'elo' && <span className="rank-method">{scoringName(method)}</span>}</div>
      {!!rows.length && <PrintButton job={{kind:'ranking',rows,method,tournamentId:t.id,filter:noFilter}} compact/>}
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
  const [history,setHistory] = useState(false)
  const selected = data.tournaments.find(t => t.id === tournamentId)
  const rounds = useMemo(() => (selected ? [selected] : realTournaments(data.tournaments)).flatMap(gameRounds), [data.tournaments,selected])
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
  const {method,settings,encounters} = scoringFor(data.settings,selected)
  const rows = useMemo(() => history ? [] : rankings(matches,settings,mode,mode === 'all' && selected && !year ? selected.players : [],method,data.players,encounters), [history,matches,settings,mode,selected,year,method,data.players,encounters])
  const view = useMemo(()=>!history && method==='elo' ? {
    scope:JSON.stringify([scope,year,until,mode,settings]),matches,settings,rows,
  } : undefined,[history,scope,year,until,mode,settings,method,matches,rows])
  const motion = useRatingMotion(view,data.version)
  return <>
    <div className="page-title"><h1>Ranglisten</h1></div>
    <div className="panel ranking-panel">
      <div className="rank-tabs" role="tablist" aria-label="Ranglistenansicht" onKeyDown={event=>{
        if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key==='End' || (event.key!=='Home' && !history)
        setHistory(next)
        event.currentTarget.querySelectorAll('button')[Number(next)].focus()
      }}>
        <button id="ranking-tab" role="tab" aria-selected={!history} aria-controls="ranking-view" tabIndex={history?-1:0} onClick={()=>setHistory(false)}><ChartNoAxesColumn size={18}/>Tabelle</button>
        <button id="encounter-tab" role="tab" aria-selected={history} aria-controls="ranking-view" tabIndex={history?0:-1} onClick={()=>setHistory(true)}><Swords size={18}/>Begegnungen</button>
      </div>
      <div id="ranking-view" role="tabpanel" aria-labelledby={history?'encounter-tab':'ranking-tab'}>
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
      {!history && <div className="rank-scope">
        <div>
          {selected ? <Trophy size={18}/> : <Globe2 size={18}/>}
          <strong>{selected ? selected.name : year ? 'Jahresrangliste ' + year : 'Ewige Rangliste'}</strong>
          <span className="rank-method">{scoringName(method)}</span>
        </div>
        {(session.admin || (!!rows.length && canPrint(session,{kind:'ranking'}))) && <div>
          {!!rows.length && <PrintButton job={{kind:'ranking',rows,method,tournamentId:selected?.id,filter:{mode,year,until}}} label="Drucken"/>}
          {session.admin && <button className="btn outline" onClick={() => show(selected
            ? <TournamentScoringEditor t={selected}/>
            : <Dialog title="Gesamtwertung"><GlobalScoringForm/></Dialog>)}>
            <SlidersHorizontal size={16}/>{selected ? 'Turnierwertung' : 'Gesamtwertung'}
          </button>}
        </div>}
      </div>}
      {history ? <EncounterList matches={matches} mode={mode}/> : <>
        {rows.length ? <RankingTable rows={rows} expanded method={method} tournamentId={selected?.id} changes={motion?.changes} filter={{mode,year,until}}/> : <Empty title="Keine Ergebnisse" text="Für diese Auswahl gibt es bisher keine gewerteten Spiele."/>}
        <div className="rank-foot"><Info size={16}/>{legend(method==='encounters')}</div>
      </>}
      </div>
    </div>
    <div className="ranking-note">
      <h3>{history ? 'So entsteht der Begegnungsstand' : 'So entsteht die Rangliste'}</h3>
      {!selected && data.tournaments.some(t => t.id === demoId) && <p className="hint">Das Beispielturnier ist aus der Gesamtwertung ausgenommen. Du kannst es über den Turnierfilter separat auswählen.</p>}
      <p className="hint">{mode === 'all' ? 'Alle drei Spielformen zählen für jeden Beteiligten.' : mode === 'single' ? 'Im Einzel zählen alle Spiele, in denen eine Person allein angetreten ist, auch gegen ein Doppel.' : 'Im Doppel zählen alle Spiele zu zweit, auch gegen eine Einzelperson.'}</p>
      {selected && !history && <p className="hint">Diese Wertung gilt nur für „{selected.name}“. {selected.id === demoId ? 'Das Beispielturnier ist aus der Gesamtwertung ausgenommen.' : 'Die Ergebnisse zählen unabhängig davon auch für die Gesamtwertung.'}{selected.classic && ' Die Gruppenplatzierung und das Finale entscheiden über den Turnierverlauf.'}</p>}
      {(history || method==='encounters') && <p className="hint">Jede Paarung zählt einmal. Wir addieren alle Tore der gewählten Spiele, rechnen sie auf fünf Siegertore um und runden die Gegentore ab. Aus 14:10 wird so 5:3. Bei Torgleichheit gewinnt die Seite mit dem alphabetisch ersten Spielernamen 5:4.</p>}
      {history ? <p className="hint">Öffne eine Begegnung, um alle Ergebnisse zu sehen. Bei offenen Spielen zeigt „Bilanz“ den Stand über alle Turniere und Jahre.</p> : method==='encounters' ? <>
        <p className="hint">Jeder startet mit {number(encounters.start)} Punkten plus {number(encounters.bonus)} je Begegnung. Die Tabelle zeigt das Mittel aus {number(encounters.iterations)} neu gemischten Durchläufen. {scoringRule(method)}</p>
        <p className="hint">Bei 5:0 bis 5:4 gibt jeder Verlierer im Einzel jeweils {encounters.single.map(number).join(' / ')} % seiner aktuellen Punkte ab. Im Doppel und bei Einzel gegen Doppel gelten {encounters.double.map(number).join(' / ')} %. Die Sieger teilen den Betrag gleichmäßig.</p>
      </> : method === 'elo' ? <>
        <p className="hint">Jeder startet mit 1000 Elo. Die Tabelle zeigt das gerundete Mittel aus {number(settings.iterations)} Durchläufen. {scoringRule(method)}</p>
        <p className="hint">Gewichte für Einzel {settings.single} %, Einzel gegen Doppel {settings.mixed} %, Doppel {settings.double} % · K-Faktor {settings.k}</p>
      </> : <p className="hint">{scoringRule(method)}</p>}
    </div>
  </>
}
