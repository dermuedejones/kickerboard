import { useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'
import { Check, GitFork, Info, ListOrdered, Pencil } from 'lucide-react'
import { groupTable, playoffRounds } from './classic'
import { canScore, ownOpenGame, ScoreEditor } from './rounds'
import { Person, Select, useApp } from './ui'
import type { Tournament } from './types'
import './classicTables.css'

function Side({ids}:{ids:string[]}) {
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

function Pair({t, slots, stage, index, previous}:{
  t:Tournament, slots:(string[]|null)[], stage:number, index:number, previous?:string
}) {
  const {show,session} = useApp()
  const bye = stage === 0 && slots.includes(null)
  // Byes never occupy a match in the saved round, so use a player to locate the fixture.
  const id = slots[0]?.[0]
  const match = id && !bye ? t.rounds[stage + 1]?.matches.find(m => m.a.includes(id) || m.b.includes(id)) : undefined
  const editable = match && canScore(t, match, session)
  const sides = slots.map((ids, i) => {
    const goals = ids && match?.score?.[match.a.includes(ids[0]) ? 0 : 1]
    const winner = (bye && ids) || goals === 5
    return <span className={'ko-side' + (winner ? ' ko-winner' : '')} key={i}>
      {ids ? <Side ids={ids}/> : <span className="ko-placeholder">
        {bye ? 'Freilos' : 'Sieger ' + previous + ' · ' + (2 * index + i + 1)}
      </span>}
      {winner && <Check size={15}/>}
      {ids && !bye && <b>{goals ?? '–'}</b>}
    </span>
  })
  if (!editable) return <div className="ko-pair">{sides}</div>
  return <button type="button" className={'ko-pair'+(session.canAdmin && !ownOpenGame(match,session) ? ' admin-score' : '')} title={match.score ? 'Ergebnis bearbeiten' : 'Ergebnis eintragen'}
    onClick={() => show(<ScoreEditor match={match} t={t}/>)}>
    {sides}<Pencil size={18} aria-hidden/>
  </button>
}

export function PlayoffBracket({t}:{t:Tournament}) {
  const stages = useMemo(() => playoffRounds(t), [t])
  const scroll = useRef<HTMLDivElement>(null)
  const current = Math.max(0, t.rounds.length - 2)
  // Later rounds in a large tree can start several screens below the first game.
  function jump(index:number) {
    const view = scroll.current
    const column = view?.firstElementChild?.children[index]
    const pair = column?.querySelector('.ko-pair')
    if (!view || !column || !pair) return
    const frame = view.getBoundingClientRect()
    view.scrollTo({
      left: view.scrollLeft + column.getBoundingClientRect().left - frame.left,
      top: view.scrollTop + pair.getBoundingClientRect().top - frame.top - view.clientHeight / 3,
    })
  }
  useLayoutEffect(() => { jump(current) }, [current, t.id, stages.length])
  if (!stages.length) return null
  return <section className="panel classic-bracket">
    <div className="live-head">
      <h2><GitFork size={20}/>K.-o.-Baum</h2>
      {stages.length > 1 && <Select label="Zur K.-o.-Runde springen" value="" onChange={value => jump(Number(value))}>
        <option value="" disabled>Zur Runde</option>
        {stages.map(({name}, i) => <option key={name} value={i}>{name}</option>)}
      </Select>}
    </div>
    <div className="ko-scroll" ref={scroll} role="region" aria-label="K.-o.-Baum" tabIndex={0}>
      <div className="ko-tree" style={{'--stages': stages.length} as CSSProperties}>
        {stages.map(({name,slots}, stage) => <section key={name} className="ko-stage">
          <h3 aria-current={stage === current && t.rounds[stage+1] && !t.finished ? 'step' : undefined}>{name}</h3>
          <div className="ko-pairs">
            {slots.map((sides, index) => <div className="ko-slot" key={index}>
              <Pair t={t} slots={sides} stage={stage} index={index} previous={stages[stage-1]?.name}/>
            </div>)}
          </div>
        </section>)}
      </div>
    </div>
  </section>
}
