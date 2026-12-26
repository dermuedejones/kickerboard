import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Check, GitFork, Maximize, Minimize, Minus, Pencil, Plus, Scan, Trophy } from 'lucide-react'
import { classicWinner, playoffRounds } from './classic'
import { Side } from './ClassicTables'
import { EncounterHint } from './EncounterHint'
import { canScore, ownOpenGame, ScoreEditor } from './rounds'
import { Select, useApp } from './ui'
import { useBracketView } from './bracketView'
import type { Tournament } from './types'
import './playoffs.css'

function Pair({t, slots, stage, index, previous, readOnly}:{
  t:Tournament, slots:(string[]|null)[], stage:number, index:number, previous?:string, readOnly:boolean
}) {
  const {show,session} = useApp()
  const bye = stage === 0 && slots.includes(null)
  // Byes never occupy a match in the saved round, so use a player to locate the fixture.
  const id = slots[0]?.[0]
  const match = id && !bye ? t.rounds[stage + 1]?.matches.find(m => m.a.includes(id) || m.b.includes(id)) : undefined
  const sides = slots.map((ids, i) => {
    const goals = ids && match?.score?.[match.a.includes(ids[0]) ? 0 : 1]
    const winner = (bye && ids) || goals === 5
    return <span className={'ko-side' + (winner ? ' ko-winner' : '')} key={i} data-team={ids?.[0]}>
      {ids ? <Side ids={ids}/> : <span className="ko-placeholder">
        {bye ? 'Freilos' : 'Sieger ' + previous + ' · ' + (2 * index + i + 1)}
      </span>}
      {winner && <Check size={16}/>}
      {ids && !bye && <b>{goals ?? '–'}</b>}
    </span>
  })
  const hint = id && match && !match.score && <EncounterHint match={match} flip={match.b.includes(id)}/>
  if (readOnly || !match || !canScore(t, match, session)) return <div className="ko-pair">{sides}{hint}</div>
  return <button type="button" className={'ko-pair'+(session.canAdmin && !ownOpenGame(match,session) ? ' admin-score' : '')} title={match.score ? 'Ergebnis bearbeiten' : 'Ergebnis eintragen'}
    onClick={() => show(<ScoreEditor match={match} t={t}/>)}>
    {sides}{hint}<Pencil size={17} aria-hidden/>
  </button>
}

function useFullscreen() {
  const panel=useRef<HTMLElement>(null)
  const [full,setFull]=useState(false)
  useEffect(()=>{
    const sync=()=>setFull(!!panel.current && document.fullscreenElement===panel.current)
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape' && !document.fullscreenElement && !document.querySelector('dialog[open]')) setFull(false)
    }
    document.addEventListener('fullscreenchange',sync)
    document.addEventListener('keydown',key)
    return ()=>{
      document.removeEventListener('fullscreenchange',sync)
      document.removeEventListener('keydown',key)
    }
  },[])
  async function toggle() {
    try {
      if(full) {
        if(document.fullscreenElement===panel.current) await document.exitFullscreen()
        setFull(false)
      } else {
        await panel.current!.requestFullscreen()
        setFull(true)
      }
    } catch {
      // Mobile browsers and embedded displays may only support filling the tab.
      setFull(!full)
    }
  }
  return {panel,full,toggle}
}

type Stages=ReturnType<typeof playoffRounds>
export function PlayoffBracket({t,dashboard=false,interact}:{t:Tournament,dashboard?:boolean,interact?:()=>void}) {
  const stages=useMemo(()=>playoffRounds(t),[t])
  return stages.length ? <Bracket key={t.id} t={t} stages={stages} dashboard={dashboard} interact={interact}/> : null
}

function Bracket({t,stages,dashboard,interact}:{t:Tournament,stages:Stages,dashboard:boolean,interact?:()=>void}) {
  const champion=useMemo(()=>classicWinner(t),[t])
  const current=Math.max(0,t.rounds.length-2)
  const {panel,full,toggle}=useFullscreen()
  const doubles=t.classic?.format!=='single'
  const {viewport,view,panning,pannable,jump,changeZoom,fit}=useBracketView(stages.length,doubles,dashboard || full,current)
  const {zoom,header,width,height,treeHeight}=view

  // Only animate newly populated slots, not a reload or a change of zoom.
  const previous=useRef<Map<string,string>|null>(null)
  useLayoutEffect(()=>{
    const known=previous.current
    const next=new Map<string,string>()
    const motion=known && !matchMedia('(prefers-reduced-motion: reduce)').matches
    const slots=viewport.current!.querySelectorAll<HTMLElement>('.ko-side,.ko-champion')
    slots.forEach((node,i)=>{
      const team=node.dataset.team
      if(!team)return
      const key=String(i)
      next.set(key,team)
      if(!motion || known.get(key)===team)return
      node.animate?.([{opacity:0,transform:'translateX(-22px)'},{opacity:1,transform:'none'}],
        {duration:520,delay:140,easing:'cubic-bezier(.15,.83,.3,1)',fill:'backwards'})
    })
    previous.current=next
  },[stages,viewport])

  const fullLabel=full?'Vollbild beenden':'K.-o.-Baum im Vollbild'
  const small=zoom<.78
  const style={
    '--ko-height':(treeHeight+38)+'px','--ko-head':header+'px',
    '--ko-stage-width':(width/stages.length/zoom)+'px','--ko-zoom':zoom,
    '--ko-frame':height+'px','--ko-logical':treeHeight+'px'
  } as CSSProperties
  return <section ref={panel} className="panel classic-bracket" data-expanded={full} data-dashboard={dashboard}
    data-doubles={doubles} data-single-stage={stages.length===1} style={style}
    onPointerDown={interact} onKeyDown={interact} onWheel={interact}>
    <div className="ko-tools">
      <h2><GitFork size={19}/><span>{full?t.name:'K.-o.-Baum'}</span></h2>
      <div className="ko-control">
        {stages.length>1 && <Select label="Zur K.-o.-Runde springen" value="" onChange={value=>jump(Number(value))}>
          <option value="" disabled>Zur Runde</option>
          {stages.map(({name},i)=><option key={name} value={i}>{name}</option>)}
        </Select>}
        <div className="ko-zoom" role="group" aria-label="Ansichtsgröße">
          <button type="button" title="Verkleinern" aria-label="Verkleinern" disabled={zoom<=view.fit+.001}
            onClick={()=>changeZoom(zoom/1.28)}><Minus/></button>
          <button type="button" title="Gesamten Baum einpassen" aria-label="Einpassen" onClick={fit}>
            <Scan/><span>{Math.round(zoom*100)} %</span>
          </button>
          <button type="button" title="Vergrößern" aria-label="Vergrößern" disabled={zoom>=8}
            onClick={()=>changeZoom(small?Math.min(1,zoom*1.65):zoom*1.28)}><Plus/></button>
        </div>
        {!dashboard && <button type="button" className="ko-full" aria-label={fullLabel} title={fullLabel}
          onClick={toggle}>{full?<Minimize/>:<Maximize/>}</button>}
      </div>
    </div>
    <div className="ko-scroll" ref={viewport} role="region" aria-label="K.-o.-Baum" tabIndex={0}
      data-pan={pannable} data-snap={zoom===1 && pannable} {...panning} onDragStart={e=>e.preventDefault()}>
      <div className="ko-tree" style={{width}}>
        {stages.map(({name,slots}, stage) => <section key={name} className="ko-stage">
          <h3 aria-label={name} title={name} aria-current={stage===current && t.rounds[stage+1] && !t.finished ? 'step':undefined}>
            {view.columnWidth<108 ? ['F','HF','VF','AF','1/16','1/32'][stages.length-1-stage] : name}
          </h3>
          <div className="ko-frame">
            <div className="ko-pairs">
              {slots.map((sides,index)=>{
                const final=stage===stages.length-1
                const advanced=final?champion:stages[stage+1].slots[Math.floor(index/2)][index%2]
                const path=champion && advanced?.[0]===champion[0]
                return <div className="ko-slot" key={index} data-won={!!advanced} data-path={!!path}
                  data-incoming={stage>0 && sides.some(Boolean)}>
                  <Pair t={t} slots={sides} stage={stage} index={index} previous={stages[stage-1]?.name} readOnly={dashboard}/>
                  {final && champion && <div className="ko-champion" data-team={champion[0]}>
                    <Trophy aria-hidden="true"/>
                    <div><strong>Turniersieger</strong><Side ids={champion}/></div>
                  </div>}
                </div>
              })}
            </div>
          </div>
        </section>)}
      </div>
    </div>
  </section>
}
