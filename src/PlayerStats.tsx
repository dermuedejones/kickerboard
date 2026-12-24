import { useMemo, useState } from 'react'
import { Users } from 'lucide-react'
import { scoringLabel, scoringText } from './elo'
import { playerStats } from './playerStats.ts'
import { displayName } from './policy'
import { demoId } from './seed'
import type { Player } from './types'
import { Avatar, Dialog, Empty, Select, useApp } from './ui'
import './playerStats.css'

function rate(wins:number, played:number) {
  return played ? (Math.round(1000 * wins / played) / 10).toLocaleString('de-DE') + ' %' : '–'
}

export function PlayerStats({ player:{id}, tournamentId }: { player:Player, tournamentId?:string }) {
  const { data, players } = useApp()
  const player = players.get(id)
  const cups = data.tournaments.filter(t => t.players.includes(id))
  const [scope, setScope] = useState(tournamentId ?? (cups.length === 1 && cups[0].id === demoId ? demoId : ''))
  const selected = cups.find(t => t.id === scope)
  const stats = useMemo(() => playerStats(data, id, selected?.id), [data, id, selected])
  if (!player) return <Dialog title="Spielerstatistik">
    <Empty title="Profil entfernt" text="Dieses Spielerprofil ist nicht mehr verfügbar."/>
  </Dialog>
  const { row, method, partner, streak, recent } = stats
  const teammate = partner && players.get(partner.id)
  const won = recent.at(-1)?.won
  const formats = [['Einzel', stats.single], ['Doppel', stats.double]] as const
  return <Dialog title="Spielerstatistik">
    <div className="player-stats">
      <div className="ps-player">
        <Avatar player={player} size={52}/>
        <div>
          <strong>{displayName(player)}</strong>
          {row.played > 0 && <span>Platz {row.rank}</span>}
        </div>
        <div className="ps-elo"><b>{scoringText(row,method)}</b> {scoringLabel(method)}</div>
      </div>
      <Select label="Turnier für Statistik" value={selected?.id ?? ''} onChange={setScope}>
        <option value="">Gesamt · ohne Beispielturnier</option>
        {cups.map(cup => <option value={cup.id} key={cup.id}>{cup.name}{cup.id === demoId && ' (Beispiel)'}</option>)}
      </Select>
      {!row.played ? <p className="ps-empty">Für diese Auswahl gibt es noch keine Ergebnisse.</p> : <>
        <dl className="ps-totals">
          <div><dt>Spiele</dt><dd>{row.played}</dd></div>
          <div><dt>Siege</dt><dd>{row.wins}</dd></div>
          <div><dt>Niederlagen</dt><dd>{row.losses}</dd></div>
          <div><dt>Teamtore</dt><dd>{row.goalsFor}:{row.goalsAgainst}</dd></div>
        </dl>
        <div className="ps-rate">
          <div className="ps-heading">Siegquote<strong>{scoringText(row, 'winRate')}</strong></div>
          <div aria-hidden="true"><span style={{width:row.wins / row.played * 100 + '%'}}/></div>
        </div>
        <div className="ps-heading">
          <h3>Letzte Spiele</h3>
          <span>{streak === 1 ? (won ? 'Zuletzt gewonnen' : 'Zuletzt verloren') :
            streak + (won ? ' Siege' : ' Niederlagen') + ' in Folge'}</span>
        </div>
        <ol className="ps-form" aria-label="Letzte Spiele, neuestes rechts">
          {recent.map((result,i) => <li key={i} className={result.won ? 'ps-win' : 'ps-loss'}>
            <span>{result.won ? 'Sieg' : 'Niederlage'}</span>
            <strong>{result.scored}:{result.conceded}</strong>
          </li>)}
        </ol>
        <table className="ps-split">
          <thead><tr><th>Spielform</th><th>Spiele</th><th>Siege</th><th>Quote</th><th>Tore</th></tr></thead>
          <tbody>{formats.map(([name, record]) => <tr key={name}>
            <th scope="row">{name}</th>
            <td>{record.played}</td><td>{record.wins}</td><td>{rate(record.wins, record.played)}</td>
            <td>{record.goalsFor}:{record.goalsAgainst}</td>
          </tr>)}</tbody>
        </table>
        {teammate && <div className="ps-partner">
          <Avatar player={teammate} size={36}/>
          <div>
            <span><Users size={14}/>Häufigstes Doppel</span>
            <strong>Mit {displayName(teammate)}</strong>
          </div>
          <span>{partner.wins} von {partner.played} gewonnen</span>
        </div>}
      </>}
    </div>
  </Dialog>
}
