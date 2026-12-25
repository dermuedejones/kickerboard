import { useMemo } from 'react'
import { Info, ListOrdered } from 'lucide-react'
import { groupTable } from './classic'
import { Person } from './ui'
import type { Tournament } from './types'
import './classicTables.css'

export function Side({ids}:{ids:string[]}) {
  return <span className="classic-side">
    {ids.map(id => <Person key={id} id={id} size={ids.length === 2 ? 22 : 26}/>)}
  </span>
}

export function GroupTables({t}:{t:Tournament}) {
  const tables = useMemo(() => t.classic?.groups?.map((_, i) => groupTable(t, i)), [t])
  if (!tables?.length || !t.classic) return null
  const {qualifiers,format} = t.classic
  return <div className="classic-groups">
    {tables.map((table, i) => {
      const name = 'Gruppe ' + String.fromCharCode(65 + i)
      return <section className="panel classic-group" key={name}>
        <div className="live-head">
          <h2><ListOrdered size={20}/>{name}</h2>
          <span>Platz {qualifiers === 1 ? '1' : '1–' + qualifiers} weiter</span>
        </div>
        <table aria-label={name}>
          <thead><tr>
            <th scope="col" title="Platz">#</th>
            <th scope="col">{format === 'double' ? 'Team' : format === 'single' ? 'Spieler' : 'Name'}</th>
            <th scope="col" title="Spiele">Sp.</th>
            <th scope="col">Tore</th>
            <th scope="col" title="Tordifferenz">Diff.</th>
            <th scope="col" title="Punkte">Pkt.</th>
          </tr></thead>
          <tbody>{table.map((row, rank) => {
            const diff = row.goalsFor - row.goalsAgainst
            return <tr key={row.ids[0]} className={rank < qualifiers ? 'qualifying' : ''}>
              <td><span>{rank + 1}</span></td>
              <th scope="row"><Side ids={row.ids}/></th>
              <td>{row.played}</td>
              <td>{row.goalsFor}:{row.goalsAgainst}</td>
              <td>{diff > 0 && '+'}{diff}</td>
              <td>{row.points}</td>
            </tr>
          })}</tbody>
        </table>
      </section>
    })}
    <p className="classic-rules"><Info size={16}/>Ein Sieg zählt 3 Punkte. Bei Gleichstand entscheiden zuerst die Tordifferenz, dann die erzielten Tore und zuletzt die Reihenfolge der Auslosung.</p>
  </div>
}
