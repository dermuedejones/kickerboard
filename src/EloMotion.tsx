import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, TrendingUp } from 'lucide-react'
import { completedRatings, type Change, type RatingView } from './eloChanges'
import { demoId, realTournaments } from './seed'
import { Avatar, games, useApp } from './ui'
import { displayName } from './policy'
import { Dismissible } from './Dismissible'
import type { State, Tournament } from './types'
import './eloMotion.css'

type Movement = NonNullable<ReturnType<typeof completedRatings>> & {scope:string,version:number}
export function useRatingMotion(view:RatingView | undefined,version:number) {
  const previous = useRef<RatingView>(undefined)
  const [motion,setMotion] = useState<Movement>()
  useEffect(()=>{
    const before = previous.current
    previous.current = view
    if (!before || !view) { setMotion(undefined); return }
    const result = completedRatings(before,view)
    // Keep an ongoing animation across an unrelated update, e.g. a nickname.
    if (result !== undefined) setMotion(result ? {...result,scope:view.scope,version} : undefined)
  },[view,version])
  useEffect(()=>{
    if (!motion) return
    const timer = setTimeout(()=>setMotion(undefined),6200)
    return ()=>clearTimeout(timer)
  },[motion])
  return motion?.scope===view?.scope ? motion : undefined
}

export function useTournamentElo(data:State|null,t?:Tournament) {
  const [dismissed,setDismissed] = useState<number>()
  const local = !t?.scoring || t.scoring.mode==='elo'
  const view = useMemo(()=>{
    if (!data || !t || (!local && (t.id===demoId || data.settings.rankingMethod==='encounters'))) return
    const settings = local && t.scoring ? t.scoring.elo : data.settings
    const tournamentMatches = games(t)
    return {
      scope:JSON.stringify([t.id,local,settings]),settings,tournamentMatches,
      matches:local ? tournamentMatches : realTournaments(data.tournaments).flatMap(games),
    }
  },[data,t,local])
  const motion = useRatingMotion(view,data?.version ?? 0)
  return motion && {...motion,label:local ? 'Turnier-Elo' : 'Gesamt-Elo',
    dismissed:motion.version===dismissed,dismiss:()=>setDismissed(motion.version)}
}

type Update = NonNullable<ReturnType<typeof useTournamentElo>>
export const signed = (amount:number)=>(amount>0?'+':'')+amount

// Keep the accessible value stable while only the visual number counts.
function Counter({from,to}:Change) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(()=>{
    const node = ref.current!
    if (from===to || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const start = performance.now()
    let frame:number
    function count(now:number) {
      const remaining = Math.min(1,Math.max(0,1-(now-start)/820))
      node.dataset.count = String(Math.round(to+(from-to)*remaining**3))
      if (remaining>0) frame=requestAnimationFrame(count)
      else delete node.dataset.count
    }
    count(start)
    return ()=>{cancelAnimationFrame(frame); delete node.dataset.count}
  },[from,to])
  return <span className="elo-counter" ref={ref}>{to}</span>
}

export function EloNumber({value,change}:{value:number,change?:Change}) {
  if (!change || change.to!==value || change.from===value) return <>{value}</>
  const delta = signed(value-change.from)
  return <span className="elo-shift" data-delta={delta} aria-label={value+' Elo, Änderung '+delta}>
    <Counter {...change}/>
  </span>
}

export function EloToast({elo,saved,onDismiss}:{elo:Update,saved:boolean,onDismiss:()=>void}) {
  const {players,session} = useApp()
  const multiple = elo.matches.length>1
  const results = [...elo.changes].sort(([a],[b])=> Number(b===session.playerId)-Number(a===session.playerId))
  return <Dismissible className="toast elo-toast" role="status" label="Benachrichtigung schließen" onDismiss={onDismiss}>
    <div className="elo-summary">
      <div className="elo-head">
        {saved ? <CheckCircle2 size={16}/> : <TrendingUp size={16}/>}
        {multiple ? elo.matches.length+' Ergebnisse' : saved ? 'Ergebnis gespeichert' : 'Spiel beendet'}
        <b>{elo.label}</b>
      </div>
      <div className="elo-people">{results.slice(0,4).map(([id,change])=>{
        const player = players.get(id)
        if (!player) return null
        const delta = signed(change.to-change.from)
        return <div key={id} className="elo-person" title={displayName(player)}>
          <Avatar player={player} size={24}/>
          <span>{id===session.playerId ? 'Du' : displayName(player)}</span>
          <strong><Counter {...change}/></strong>
          <b className="elo-badge" data-delta={delta}>{delta}</b>
        </div>
      })}</div>
    </div>
  </Dismissible>
}
