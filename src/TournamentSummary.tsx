import { useMemo } from 'react'
import { BookOpen, CalendarDays, ChartNoAxesColumn, Goal, Images, Smile, Swords, Trophy, Users } from 'lucide-react'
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

export function TournamentDetails({t}:{t:Tournament}) {
  const {stats,offline} = useTournamentStats(t.id)
  return <Dialog title={t.name}>
    <div className="cup-details">
      {t.image && <img src={t.image} alt="Turnierbild"/>}
      <div className="cup-facts">
        <span><Trophy/>{kindName(t)}</span>
        <span><CalendarDays/>{prettyDate(t.date)}</span>
        <span><ChartNoAxesColumn/>{scoringName(t.scoring?.mode ?? 'elo')}</span>
      </div>
      <TournamentSummary stats={stats.get(t.id)}/>
      {offline && <StatsUnavailable/>}
      {t.description && <p>{t.description}</p>}
    </div>
  </Dialog>
}
