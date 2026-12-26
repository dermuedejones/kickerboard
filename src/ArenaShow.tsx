import { useEffect, useRef, type CSSProperties } from 'react'
import { Crown, Trophy, X } from 'lucide-react'
import type { ArenaEvent } from './arenaEvents'
import type { Tournament } from './types'
import { stageName } from './classic'
import { displayName } from './policy'
import { Avatar, modeName, shortName, useApp } from './ui'

// Two paper cannons, with gravity, horizontal drag and independently tumbling strips.
function Confetti({victory}:{victory:boolean}) {
  const ref=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const canvas=ref.current!
    const ctx=canvas.getContext('2d')
    const reduce=matchMedia('(prefers-reduced-motion: reduce)')
    if (!ctx || reduce.matches) return
    const width=canvas.clientWidth
    const height=canvas.clientHeight
    const ratio=Math.min(window.devicePixelRatio,1.5,1920/width)
    canvas.width=width*ratio
    canvas.height=height*ratio
    ctx.scale(ratio,ratio)
    const style=getComputedStyle(canvas)
    const accent=style.getPropertyValue('--lime').trim()
    const colors=[accent,'#fff','#ffcf5a','#73e4e6',victory?'#ffad38':accent]
    const start=performance.now()
    const paper=Array.from({length:victory?155:68},(_,i)=>({
      dir:i%2?1:-1, speed:.15+Math.random()*.87, lift:.7+Math.random()*1.75,
      size:Math.max(3,Math.min(width,height)*.007)*(.6+Math.random()),
      spin:Math.random()*8+5, phase:Math.random()*6.28,delay:Math.random()*(victory?.5:.2),
      color:colors[i%colors.length]
    }))
    let frame=0
    function draw(now:number) {
      ctx!.clearRect(0,0,width,height)
      if (reduce.matches) return
      for (const p of paper) {
        const t=(now-start)/1000-p.delay
        if(t<0)continue
        const elapsed=t*(victory?1:1.55)
        const x=width*((p.dir===1?-.01:1.01)+p.dir*p.speed*(1-Math.exp(-elapsed*1.25))*.78)
        const y=height*(.84-p.lift*elapsed+1.07*elapsed*elapsed)
        if(y>height+30 || y< -30) continue
        ctx!.save()
        ctx!.translate(x+Math.sin(t*7+p.phase)*10,y)
        ctx!.rotate(p.phase+t*p.spin*.7)
        ctx!.scale(Math.cos(t*p.spin+p.phase),1)
        ctx!.fillStyle=p.color
        ctx!.fillRect(-p.size*.5,-p.size,p.size,p.size*2.15)
        ctx!.restore()
      }
      frame=requestAnimationFrame(draw)
    }
    frame=requestAnimationFrame(draw)
    return ()=>cancelAnimationFrame(frame)
  },[victory])
  return <canvas aria-hidden="true" ref={ref}/>
}

export function ArenaShow({t,event,duration,dismiss}:{
  t:Tournament,event:ArenaEvent,duration:number,dismiss:()=>void
}) {
  const {branding,players}=useApp()
  const {cue,match,score,side,preview}=event
  const win=cue==='win'
  const intro=cue==='intro'
  const round=match.extra ? -1 : t.rounds.findIndex(r=>r.matches.some(m=>m.id===match.id))
  const games=match.extra ? t.extraGames : t.rounds[round]?.matches
  const game=(games?.findIndex(m=>m.id===match.id) ?? -1)+1
  const title=intro?'Anpfiff':win?'Sieg!':score?.includes(5)?'5. Tor!':'Tor!'
  const caption=intro?'Zuerst 5 Tore':win?'Spiel beendet':score?.includes(5)?'Bestätigung offen':
    score?.includes(4)?score[0]===score[1]?'Entscheidungstor':'Matchball':'Live-Spielstand'
  function team(key:'a'|'b') {
    const ids=match[key].filter(id=>players.has(id))
    const names=ids.map(id=>displayName(players.get(id)!))
    const spotlight=side===key
    return <div className={'arena-team team-'+key} data-spot={spotlight}>
      <div className="arena-faces">
        {spotlight && win && <Crown aria-label="Sieger" fill="currentColor"/>}
        {ids.map(id=><Avatar player={players.get(id)!} key={id} size={160}/>)}
        {!ids.length && <span className="avatar initials">{key.toUpperCase()}</span>}
      </div>
      <strong title={names.join(' & ')}>
        {names.length?names.map(n=>names.length>1?shortName(n):n).join(' & '):'Team '+key.toUpperCase()}
      </strong>
    </div>
  }
  return <section className="arena-show" data-cue={cue} data-side={side} data-preview={!!preview}
    style={{'--arena-time':duration+'ms'} as CSSProperties} aria-label={title} onClick={dismiss}>
    <div className="arena-pitch" aria-hidden="true"/>
    <div className="arena-sashes" aria-hidden="true"><i/><i/></div>
    {!intro && <Confetti victory={win}/>}
    <div className="arena-brand"><img src={branding.icon||'/mark.svg'} alt=""/><span>{t.name}</span></div>
    {preview && <span className="arena-preview">Vorschau</span>}
    <button className="arena-close" aria-label="Effekt schließen" onClick={e=>{e.stopPropagation();dismiss()}}><X/></button>
    <div className="arena-stage">
      <div className="arena-headline">
        {win && <Trophy aria-hidden="true"/>}
        <h2>{title}</h2>
      </div>
      <div className="arena-duel">
        {team('a')}
        {score ? <div className="arena-tally"><b data-lit={side==='a'}>{score[0]}</b><span>:</span><b data-lit={side==='b'}>{score[1]}</b></div>
          : <div className="arena-versus">VS</div>}
        {team('b')}
      </div>
      <div className="arena-ribbon">{caption}</div>
    </div>
    <div className="arena-footer">{!preview && game>0 && (match.extra
      ? <>Zusatzspiel Z{game}<i/></>
      : <>{stageName(t,round)}<i/>Spiel {game}<i/></>)}{modeName(match)}</div>
  </section>
}
