import { useMemo, useState } from 'react'
import { ChartNoAxesColumn, Swords, Users } from 'lucide-react'
import { scoringLabel, scoringText } from './elo'
import { noFilter, playerStats, type Comparison, type StatsFilter } from './playerStats.ts'
import { EloChart } from './EloChart'
import { PrintButton } from './PrintButton'
import { displayName } from './policy'
import { demoId } from './seed'
import type { Player } from './types'
import { Avatar, Dialog, Empty, Select, useApp } from './ui'
import './playerStats.css'

function rate(wins:number, played:number) {
  return played ? (Math.round(1000 * wins / played) / 10).toLocaleString('de-DE') + ' %' : '–'
}

function filterLabel({mode,year,until}:StatsFilter) {
  const month = new Date(2024,until-1,1).toLocaleDateString('de-DE',{month:'long'})
  return [mode==='single'?'Einzel':mode==='double'?'Doppel':'',year && (until===12?year:'bis '+month+' '+year)].filter(Boolean).join(' · ')
}

function ComparisonPanel({stats,player}:{stats:ReturnType<typeof playerStats>,player:Player}) {
  const {players} = useApp()
  const [picked,setPicked] = useState('')
  const other = stats.comparisons.find(p=>p.id===picked) ?? stats.comparisons[0]
  const opponent = players.get(other.id)!
  const {against,together} = other
  function highlight(record:Comparison,kind:'against'|'together') {
    const teammate = kind==='together'
    const {played,wins} = record[kind]
    return <button type="button" className="ps-highlight" aria-pressed={record===other} onClick={()=>setPicked(record.id)}>
      {teammate ? <Users size={17}/> : <Swords size={17}/>}
      <span>{teammate?'Bestes Doppel':'Schwierigster Gegner'}<strong>{displayName(players.get(record.id)!)}</strong></span>
      <span>{wins} von {played} gewonnen</span>
    </button>
  }
  return <section className="ps-compare">
    <Select label="Vergleich mit" value={other.id} onChange={setPicked}>
      {stats.comparisons.map(p=><option key={p.id} value={p.id}>{displayName(players.get(p.id)!)}</option>)}
    </Select>
    <div className="ps-duel">
      <div><Avatar player={player} size={44}/><strong>{displayName(player)}</strong></div>
      <div><b>{against.wins} : {against.played-against.wins}</b>Siege</div>
      <div><Avatar player={opponent} size={44}/><strong>{displayName(opponent)}</strong></div>
    </div>
    {against.played ? <>
      <div className="ps-heading"><h3>Gegeneinander</h3><span>{against.played} {against.played===1?'Spiel':'Spiele'} · {against.goalsFor}:{against.goalsAgainst} Tore</span></div>
      <ol className="ps-form" aria-label="Letzte Duelle, neuestes rechts">
        {other.recent.map((result,i)=><li key={i} className={result.won?'ps-win':'ps-loss'}>
          <span>{result.won?'Sieg':'Niederlage'}</span><strong>{result.scored}:{result.conceded}</strong>
        </li>)}
      </ol>
    </> : <p className="ps-empty">Noch keine Spiele gegeneinander.</p>}
    {together.played>0 && <div className="ps-heading ps-pair">
      <h3>Im selben Team</h3>
      <span>{together.wins} von {together.played} gewonnen · {together.goalsFor}:{together.goalsAgainst} Tore</span>
    </div>}
    <p className="ps-explanation">Ergebnisse aus Sicht von {displayName(player)}. Bei Doppeln zählt das Teamergebnis.</p>
    {(stats.best || stats.toughest) && <>
      <h3>Nach Siegquote</h3>
      <p className="ps-explanation">Ab zwei Begegnungen. Bei gleicher Quote zählen mehr Spiele.</p>
      {stats.best && highlight(stats.best,'together')}
      {stats.toughest && highlight(stats.toughest,'against')}
    </>}
  </section>
}

export function PlayerStats({ player:{id}, tournamentId, filter=noFilter }: {
  player:Player, tournamentId?:string, filter?:StatsFilter
}) {
  const { data, players } = useApp()
  const player = players.get(id)
  const cups = data.tournaments.filter(t => t.players.includes(id))
  const [scope, setScope] = useState(tournamentId ?? (cups.length === 1 && cups[0].id === demoId ? demoId : ''))
  const selected = cups.find(t => t.id === scope)
  const [filters,setFilters] = useState(filter)
  const [compare,setCompare] = useState(false)
  const caption = filterLabel(filters)
  const stats = useMemo(() => playerStats(data, id, selected?.id, filters), [data, id, selected, filters])
  if (!player) return <Dialog title="Spielerstatistik">
    <Empty title="Profil entfernt" text="Dieses Spielerprofil ist nicht mehr verfügbar."/>
  </Dialog>
  const { row, method, partner, streak, recent } = stats
  const teammate = partner && players.get(partner.id)
  const won = recent.at(-1)?.won
  const formats = [['Einzel', stats.single], ['Doppel', stats.double]] as const
  // The profile always shows actual games beneath the ranking summary.
  const total = (key:keyof typeof stats.single) => stats.single[key]+stats.double[key]
  const played = total('played')
  const wins = total('wins')
  return <Dialog title="Spielerstatistik">
    <div className="player-stats">
      <div className="ps-player">
        <Avatar player={player} size={52}/>
        <div>
          <strong>{displayName(player)}</strong>
          {row.played > 0 && <span>Platz {row.rank}{method==='encounters' && ' · '+row.played+(row.played===1?' Begegnung':' Begegnungen')}</span>}
        </div>
        <div className="ps-elo"><b>{scoringText(row,method)}</b> {scoringLabel(method)}</div>
      </div>
      <Select label="Turnier für Statistik" value={selected?.id ?? ''} onChange={value=>{
        setScope(value)
        setFilters(noFilter)
      }}>
        <option value="">Gesamt · ohne Beispielturnier</option>
        {cups.map(cup => <option value={cup.id} key={cup.id}>{cup.name}{cup.id === demoId && ' (Beispiel)'}</option>)}
      </Select>
      {caption && <div className="ps-scope"><span>{caption}</span>
        <button type="button" className="text-button" onClick={()=>setFilters(noFilter)}>Filter zurücksetzen</button>
      </div>}
      <PrintButton job={{kind:'certificate',playerId:id,tournamentId:selected?.id ?? '',filter:filters}} className="ps-certificate"/>
      {!row.played ? <p className="ps-empty">Für diese Auswahl gibt es noch keine Ergebnisse.</p> : <>
        <div className="segmented ps-tabs" role="group" aria-label="Statistikansicht">
          <button type="button" aria-pressed={!compare} onClick={()=>setCompare(false)}><ChartNoAxesColumn size={15}/>Übersicht</button>
          <button type="button" aria-pressed={compare} onClick={()=>setCompare(true)}><Swords size={15}/>Direktvergleich</button>
        </div>
        {compare && <ComparisonPanel stats={stats} player={player}/>}
        <div hidden={compare}>
        <dl className="ps-totals">
          <div><dt>Spiele</dt><dd>{played}</dd></div>
          <div><dt>Siege</dt><dd>{wins}</dd></div>
          <div><dt>Niederlagen</dt><dd>{played-wins}</dd></div>
          <div><dt>Teamtore</dt><dd>{total('goalsFor')}:{total('goalsAgainst')}</dd></div>
        </dl>
        <div className="ps-rate">
          <div className="ps-heading">Siegquote<strong>{rate(wins,played)}</strong></div>
          <div aria-hidden="true"><span style={{width:wins / played * 100 + '%'}}/></div>
        </div>
        {stats.timeline && <EloChart timeline={stats.timeline}/>}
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
        </div>
      </>}
    </div>
  </Dialog>
}
