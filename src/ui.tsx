import { gameRounds } from './schedule'
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X, Check, ChevronDown } from 'lucide-react'
import { scoringLabel, scoringName, scoringText } from './elo'
import { displayName } from './policy'
import { EloNumber, type useTournamentElo } from './EloMotion'
import { PlayerStats } from './PlayerStats.tsx'
import type { StatsFilter } from './playerStats'
import type { Change } from './eloChanges'
import type { Branding, Session, State, Tournament, Player, Match, RankingRow, ScoreChange, ScoringMode } from './types'

export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
export const prettyDate = (s: string) => new Date(s + 'T12:00:00').toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })
export const kindName = (t: Tournament) => (t.classic ? 'Gruppen & Playoffs · ' : '') + (t.kind === 'day' ? 'Tagesturnier' : 'Mehrtägiges Turnier')
export const modeName = (m: Pick<Match,'a'|'b'>) => m.a.length !== m.b.length ? 'Einzel gegen Doppel' : m.a.length === 2 ? 'Doppel' : 'Einzel'
export const games = (t: Tournament) => gameRounds(t).flatMap(r => r.matches)
export const number = (value: number) => value.toLocaleString('de-DE')
export const linkTo = (t: Tournament) => '#turnier/' + t.id
export function shortName(name: string) {
  const parts = name.trim().split(/\s+/)
  return parts.length === 1 ? name : parts[0] + ' ' + parts.at(-1)![0] + '.'
}
interface AppData {
  elo: ReturnType<typeof useTournamentElo>
  branding: Branding
  data: State
  session: Session
  action: (path:string, body:object, message:string, route?:string) => Promise<boolean>
  players: Map<string, Player>
  show: (node: ReactNode) => void
  close: () => void
  busy: boolean
  error: string
  save: (change: Partial<State>, message: string, route?: string) => Promise<boolean>
  saveScore: (change:ScoreChange) => Promise<boolean>
}
export const AppContext = createContext<AppData | null>(null)
export function useApp() { return useContext(AppContext)! }
export function replace(data: State, t: Tournament) {
  return { tournaments: data.tournaments.map(other => other.id === t.id ? t : other) }
}

export function Avatar({ player, size = 36 }: {player: Player, size?: number}) {
  const name = player.name.trim().split(/\s+/)
  const initials = (name[0].slice(0, 1) + (name.length > 1 ? name.at(-1)![0] : '')).toUpperCase()
  const color = (player.name.charCodeAt(0) * 67 || 125) % 360
  const style = { width: size, height: size, fontSize: size * .37, backgroundColor: 'hsl(' + color + ', 44%, 90%)', color: 'hsl(' + color + ', 54%, 26%)' }
  return player.image
    ? <img className="avatar" alt="" src={player.image} width={size} height={size} />
    : <span aria-hidden className="avatar initials" style={style}>{initials || '?'}</span>
}

export function Person({id, size = 36, compact = false}: {id:string, size?:number, compact?:boolean}) {
  const { players } = useApp()
  const player = players.get(id)!
  return <span className="person" title={player.name}>
    <Avatar player={player} size={size} />
    <span>{compact ? shortName(displayName(player)) : displayName(player)}</span>
  </span>
}

export function Dialog({ title, children, wide = false, hint }: {title:string, children:ReactNode, wide?:boolean, hint?:string}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { close, busy, error } = useApp()
  // Close before React detaches the dialog so the browser can restore focus.
  useLayoutEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  useLayoutEffect(() => {
    if (error) ref.current?.scrollTo(0,0)
  }, [error])
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby="modal-heading" onCancel={e => { e.preventDefault(); if (!busy) close() }}
    onClick={e => { if (!busy && e.target === ref.current) close() }}>
    <div className="dialog-inner">
      <div className="dialog-title">
        <h2 id="modal-heading">{title}</h2>
        <button className="icon-btn" type="button" aria-label="Schließen" disabled={busy} onClick={close}><X size={21}/></button>
      </div>
      {hint && <p className="hint dialog-hint">{hint}</p>}
      {error && <div className="alert" role="alert">{error}</div>}
      {children}
    </div>
  </dialog>
}

export function Actions({children, back, label = 'Abbrechen'}:{children:ReactNode, back?:()=>void, label?:string}) {
  const { close, busy } = useApp()
  return <div className="actions">
    <button className="btn quiet" type="button" onClick={back ?? close} disabled={busy}>{label}</button>
    {children}
  </div>
}
export function Confirm({title, text, label, action, danger = false}:{title:string,text:string,label:string,action:()=>void,danger?:boolean}) {
  const {busy} = useApp()
  return <Dialog title={title} hint={text}>
    <Actions><button disabled={busy} className={danger ? 'btn danger' : 'btn primary'} onClick={action}>{label}</button></Actions>
  </Dialog>
}

export function RankingTable({rows, expanded = false, method = 'elo',tournamentId,changes,filter}: {
  rows: RankingRow[], expanded?:boolean, method?:ScoringMode, tournamentId?:string, changes?:Map<string,Change>
  filter?:StatsFilter
}) {
  const {players,show,elo} = useApp()
  const motion = changes ?? elo?.changes
  const showDiff = expanded && method !== 'goalDifference'
  const showRate = expanded && method !== 'winRate'
  return <div className="table-scroll">
    <table className={expanded ? 'rankings detailed' : 'rankings'}>
      <thead><tr>
        <th aria-label="Platz">#</th><th>Spieler</th>{method==='encounters' ? <th title="Begegnungen">Beg.</th> : <th title="Spiele">Sp.</th>}<th title="Siege">S</th><th title="Niederlagen">N</th>
        {expanded && <th>Tore</th>}
        {showDiff && <th title="Tordifferenz">Diff.</th>}
        {showRate && <th title="Siegquote">Siege %</th>}
        <th title={scoringName(method)}>{scoringLabel(method)}</th>
      </tr></thead>
      <tbody>{rows.map(row => {
        const player = players.get(row.id)!
        const diff = showDiff && scoringText(row,'goalDifference')
        const rate = showRate && scoringText(row,'winRate')
        return <tr key={row.id}>
          <td><span className={'rank rank-' + (row.played ? row.rank : 'none')}>{row.played ? row.rank : '–'}</span></td>
          <td><button className="ranking-profile" type="button" aria-haspopup="dialog"
            aria-label={'Statistik von '+displayName(player)} title="Spielerstatistik"
            onClick={()=>show(<PlayerStats player={player} tournamentId={tournamentId} filter={filter}/>)}>
            <Person id={row.id} size={32}/>
          </button>
            {expanded && <span className="mobile-stats">{row.goalsFor}:{row.goalsAgainst}{showDiff && ' ('+diff+')'}{showRate && ' · '+rate}</span>}
          </td>
          <td>{row.played}</td><td>{row.wins}</td><td>{row.losses}</td>
          {expanded && <td>{row.goalsFor}:{row.goalsAgainst}</td>}
          {showDiff && <td>{diff}</td>}
          {showRate && <td>{rate}</td>}
          <td>{method==='elo' ? <EloNumber value={row.rating} change={motion?.get(row.id)}/> : scoringText(row,method)}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}

export function Select({value, onChange, children, label, disabled = false}: {
  value:string, onChange:(s:string)=>void, children:ReactNode, label:string, disabled?:boolean
}) {
  return <span className="select">
    <select aria-label={label} disabled={disabled} value={value} onChange={e => onChange(e.target.value)}>{children}</select>
    <ChevronDown size={16}/>
  </span>
}

export function Empty({title, text, children}: {title:string,text:string,children?:ReactNode}) {
  return <div className="empty"><h3>{title}</h3><p className="hint">{text}</p>{children}</div>
}

export function Selector({selected, label, onClick}: {selected:boolean,label:string,onClick:()=>void}) {
  return <button type="button" role="radio" aria-checked={selected} className={'choice' + (selected ? ' selected' : '')} onClick={onClick}>
    {selected && <Check size={16}/>} {label}
  </button>
}
