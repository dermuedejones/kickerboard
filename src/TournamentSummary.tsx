import { useMemo } from 'react'
import { ArrowLeftRight, BookOpen, CalendarDays, ChartNoAxesColumn, Goal, Images, MonitorPlay, Smile, Swords, Trophy, Users } from 'lucide-react'
import { Reaction } from './ReactionsPanel'
import { PrintButton } from './PrintButton'
import { isOpen } from './policy'
import { Dialog, kindName, number, prettyDate } from './ui'
import { scoringName } from './elo'
import { useLiveJson } from './useLiveJson'
import type { Tournament, TournamentStats } from './types'
import './tournamentSummary.css'

const metrics = [
  ['participants', Users, 'Teilnehmer', 'Alle Teilnehmer, einschließlich pausierender Spieler'],
  ['games', Swords, 'Spiele', 'Gespielte Partien mit Ergebnis'],
  ['goals', Goal, 'Tore', 'Tore beider Seiten in allen gespielten Partien'],
  ['photos', Images, 'Fotos', 'Fotos in der Turniergalerie'],
  ['entries', BookOpen, 'Gästebuch', 'Gästebucheinträge'],
  ['reactions', Smile, 'Reaktionen', 'Alle Reaktionen auf das Turnier, Spiele, Fotos und Gästebucheinträge'],
] as const

// One request for the entire admin list. A public dialog requests only its own tournament.
export function useTournamentStats(scope:string|null) {
  const path = scope === null ? null : '/api/tournament-stats' + (scope ? '/'+scope : '')
  const {data,offline} = useLiveJson<{items:TournamentStats[]}>(path)
  const stats = useMemo(()=>new Map(data?.items.map(item=>[item.id,item])),[data])
  return {stats,offline}
}

export function TournamentSummary({stats}:{stats?:TournamentStats}) {
  return <dl className="tournament-stats" aria-label="Turnierstatistik" aria-busy={!stats}>
    {metrics.map(([key,Icon,label,description])=>
      <div key={key} data-stat={key} title={description}>
        <dt>{label}</dt>
        <dd><Icon aria-hidden="true"/>{stats ? number(stats[key]) : '–'}</dd>
      </div>
    )}
  </dl>
}

export function StatsUnavailable() {
  return <div className="hint small" role="status">Die Turnierstatistik kann gerade nicht aktualisiert werden.</div>
}

export function TournamentDetails({t,onSwitch}:{t:Tournament,onSwitch?:()=>void}) {
  const {stats,offline} = useTournamentStats(t.id)
  return <Dialog title={t.name}>
    <div className="cup-details">
      {onSwitch && <>
        <div className="detail-actions">
          <button className="btn primary" type="button" onClick={()=>{location.hash='dashboard/'+t.id}}>
            <MonitorPlay size={17}/>Dashboard
          </button>
          <button className="btn outline" type="button" aria-haspopup="dialog" onClick={onSwitch}>
            <ArrowLeftRight size={17}/>Turnier wechseln
          </button>
        </div>
        <div className="detail-reactions">
          <strong>Turnierreaktionen</strong>
          <Reaction kind="tournament" id={t.id} label={'Turnier '+t.name}/>
        </div>
      </>}
      <PrintButton job={{kind:'tournament',t}}/>
      {t.image && <img src={t.image} alt="Turnierbild"/>}
      <div className="cup-facts">
        <span><Trophy/>{kindName(t)}</span>
        <span><CalendarDays/>{prettyDate(t.date)}</span>
        <span><ChartNoAxesColumn/>{scoringName(t.scoring?.mode ?? 'elo')}</span>
        {onSwitch && <span><Users/>{t.finished?'Beendet':isOpen(t)?'Anmeldung offen':'Anmeldung geschlossen'}</span>}
      </div>
      <TournamentSummary stats={stats.get(t.id)}/>
      {offline && <StatsUnavailable/>}
      {t.description && <p>{t.description}</p>}
    </div>
  </Dialog>
}
