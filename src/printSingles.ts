import { scoringName, scoringText } from './elo'
import type { StatsFilter, playerStats } from './playerStats'
import { displayName } from './policy'
import { type Art, Sheet, green, ink, muted, gold, stroke, pale, white, width, mid, height } from './printPage'
import type { Player, Tournament } from './types'
import type { PrintGame } from './printData'
import { modeName, prettyDate } from './ui'

export function filterText({year,until,mode}:StatsFilter) {
  const month=new Date(2024,until-1,1).toLocaleDateString('de-DE',{month:'long'})
  return [mode==='all'?'Alle Spielformen':mode==='single'?'Einzel':'Doppel',
    year && (until===12?year:'Januar bis '+month+' '+year)].filter(Boolean).join(' · ')
}

// Gold leaves follow the edge of the portrait.
function laurels(s:Sheet,cy:number) {
  for (const sign of [-1,1]) {
    const point=(angle:number,r:number)=>[mid+sign*Math.cos(angle)*r,cy+Math.sin(angle)*r]
    const path=(a:number,r:number)=>point(a,r).join(' ')
    for (let i=0;i<11;i++) {
      const a=1.30-i*.195
      const [x,y]=point(a,85), [x2,y2]=point(a-.2,85)
      s.line(x,y,x2,y2,gold,1.3)
      for (const dir of [-1,1]) {
        const r=85+dir*11
        s.path('M '+path(a,85)+' Q '+path(a-.14,85)+' '+path(a-.2,r)+' Q '+path(a-.08,r)+' '+path(a,85)+' Z',gold)
      }
    }
  }
  s.path('M '+mid+' '+(cy+75)+' l 6 6 -6 6 -6 -6 Z',gold)
}

function awardBorder(s:Sheet) {
  for (const d of [21,25]) {
    const color=d===21?green:'#d6c199'
    const line=d===21?1.8:.7
    s.line(d,d,width-d,d,color,line)
    s.line(d,height-d,width-d,height-d,color,line)
    s.line(d,d,d,height-d,color,line)
    s.line(width-d,d,width-d,height-d,color,line)
  }
  for (const x of [25,width-25]) for (const y of [25,height-25]) {
    s.circle(x,y,4,gold)
    s.circle(x,y,1.8,white)
  }
}

export function certificate(art:Art,player:Player,scope:string,filter:StatsFilter,
    stats:ReturnType<typeof playerStats>,saying:string) {
  const s=new Sheet()
  awardBorder(s)
  s.head(art,49,'T I S C H K I C K E R')
  for (const i of [-1,0,1]) {
    const cx=mid+23*i,cy=96+3*Math.abs(i)
    const points=Array.from({length:10},(_,k)=>{
      const a=k*Math.PI/5, r=(i?7:10)*(k%2?.46:1)
      return (cx+r*Math.sin(a))+' '+(cy-r*Math.cos(a))
    })
    s.path('M '+points.join(' L ')+' Z',gold)
  }
  s.text('Spielerzertifikat',mid,149,42,true,ink,'middle')
  s.block(scope,mid,177,433,15,2,false,green)
  const cy=292
  laurels(s,cy)
  s.circle(mid,cy,70,green)
  s.circle(mid,cy,68,white)
  s.portrait(art,player,mid,cy,65)
  const nick=player.nickname?.trim()
  s.block(displayName(player),mid,nick?411:426,460,32,2)
  if (nick) s.block(player.name,mid,456,452,14,2,false,muted)
  const {row,method,single,double}=stats
  const played=single.played+double.played, wins=single.wins+double.wins
  const format=filter.mode==='all' ? single.played+' Einzel · '+double.played+' Doppel' : filterText(filter)
  const label=filter.mode==='all' && filter.year ? format+' · '+filterText(filter).split(' · ')[1] : format
  s.text(label,mid,490,11,false,muted,'middle')
  const values=[
    ['Spiele',played],['Siege',wins],['Niederlagen',played-wins],
    ['Teamtore',(single.goalsFor+double.goalsFor)+':'+(single.goalsAgainst+double.goalsAgainst)],
  ] as const
  s.line(65,506,width-65,506)
  values.forEach(([key,value],i)=>{
    const x=mid+(i-1.5)*115
    if (i) s.line(x-57.5,520,x-57.5,564)
    s.text(value,x,540,23,true,green,'middle',107)
    s.text(key,x,559,10,false,muted,'middle')
  })
  s.line(65,577,width-65,577)
  const rating=row.played
    ? 'Platz '+row.rank+'   ·   '+scoringName(method)+' '+scoringText(row,method)
      +(method==='encounters'?'   ·   '+row.played+(row.played===1?' Begegnung':' Begegnungen'):'')
    : 'Noch keine gewerteten Spiele'
  s.text(rating,mid,601,13,true,green,'middle',450)
  s.line(mid-18,636,mid+18,636,gold,2)
  s.block('„'+saying+'“',mid,677,411,17,3,true,ink)
  s.text(art.date,65,759,12,false,ink)
  s.line(65,767,225,767,muted)
  s.line(width-225,767,width-65,767,muted)
  s.text('Ausgestellt am',65,784,9,false,muted)
  s.text('Turnierleitung',width-225,784,9,false,muted)
  return [s]
}

export function resultSheet(art:Art,players:Map<string,Player>,t:Tournament,game:PrintGame) {
  const s=new Sheet(), {match}=game
  const score=match.score!
  s.head(art)
  s.text('S P I E L E R G E B N I S',mid,110,11,true,green,'middle')
  s.block(t.name,mid,164,510,32,3)
  s.text(game.stage+'   ·   Spiel '+game.number+'   ·   '+modeName(match),mid,221,13,false,muted,'middle')
  s.text(prettyDate(game.date),mid,244,11,false,muted,'middle')
  s.rect(36,276,width-72,143,pale)
  // Halfway line and centre circle with a score on each half.
  s.line(mid,276,mid,419,stroke,1.5)
  s.circle(mid,347,34,stroke)
  s.circle(mid,347,32.5,pale)
  s.circle(mid,339,4,ink)
  s.circle(mid,355,4,ink)
  for (const i of [0,1]) {
    const x=mid+(i?1:-1)*130
    const won=score[i]===5
    const ids=i?match.b:match.a
    s.text(score[i],x,378,86,true,won?green:ink,'middle')
    if (won) s.rect(x-37,414,74,5,green)
    s.text('Team '+(i?'B':'A')+(won?' · Gewonnen':''),x,454,13,true,won?green:muted,'middle')
    ids.forEach((id,j)=>{
      const p=players.get(id)!
      const y=514+100*j
      s.portrait(art,p,x-79,y,25)
      s.block(displayName(p),x+32,y-(p.nickname?16:0),155,16,p.nickname?2:4)
      if (p.nickname) s.block(p.name,x+32,y+21,155,10,4,false,muted)
    })
    s.line(x-92,720,x+92,720,muted)
    s.text('Unterschrift Team '+(i?'B':'A'),x,739,10,false,muted,'middle')
  }
  s.line(36,783,width-36,783)
  s.text('Spiel '+game.number+' · '+game.stage,36,804,9,false,muted)
  s.text('Endstand '+score.join(' : '),width-36,804,10,true,green,'end')
  return [s]
}
