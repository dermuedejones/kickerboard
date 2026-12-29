import type { Player, RankingRow, ScoringMode, Tournament } from './types'
import { scoringLabel, scoringName, scoringText } from './elo'
import { Sheet, type Art, lines, width, green, ink, muted, pale, stroke } from './printPage'
import { displayName } from './policy'
import type { printTournament, PrintGame } from './printData'
import { prettyDate } from './ui'

type Column = {title:string,x:number,limit:number,left?:boolean}
type Cell = {value:string[],bold?:boolean,color?:string,size?:number}
type TableRow = {cells:Cell[],highlight?:boolean}
const right=width-36
const cell=(value:number|string,bold=false,color=ink):Cell=>({value:[String(value)],bold,color})

// Tables split only between rows. Repeat the section and column labels
// together and reserve enough room for at least one complete row.
class Report {
  pages:Sheet[]=[]
  art:Art
  title:string
  subject:string
  y=0
  get s() {return this.pages.at(-1)!}
  constructor(art:Art,title:string,subject:string,subtitle:string) {
    this.art=art
    this.title=title
    this.subject=subject
    this.page()
    this.s.text(title,36,105,27,true)
    this.y=132
    for (const part of lines(subject,515,15,true)) {
      this.s.text(part,36,this.y,15,true,green)
      this.y+=19
    }
    this.s.text(subtitle,36,this.y+2,10,false,muted,'start',520)
    this.y+=26
  }
  page() {
    this.pages.push(new Sheet())
    this.s.head(this.art)
    this.y=92
    if (this.pages.length>1) {
      this.s.text(this.title,36,this.y,14,true)
      this.s.text(this.subject,right,this.y,10,true,green,'end',363)
      this.y+=22
    }
  }
  note(text:string,bold=false) {
    for (const part of lines(text,515,10,bold)) {
      if (this.y>767) this.page()
      this.s.text(part,36,this.y,10,bold,bold?green:muted)
      this.y+=16
    }
    this.y+=8
  }
  table(label:string,columns:Column[],rows:TableRow[],gap=11,keepTogether=false) {
    const heights=rows.map(row=>Math.max(...row.cells.map(c=>c.value.length))*12+gap)
    if (keepTogether && rows.length) {
      const total=44+heights.reduce((n,h)=>n+h,0)
      if (total<=770-114 && this.y+total>770) this.page()
    }
    const header=()=>{
      this.s.text(label,36,this.y+11,12,true,ink,'start',517)
      this.s.rect(36,this.y+21,right-36,23,pale)
      columns.forEach(c=>this.s.text(c.title,c.x,this.y+36,9,true,green,c.left?'start':'end',c.limit))
      this.y+=44
    }
    for (const [i,row] of rows.entries()) {
      const h=heights[i]
      const newPage=this.y+h+(i?0:44)>770
      if (newPage) this.page()
      if (i===0 || newPage) header()
      if (row.highlight) this.s.rect(36,this.y,2.4,h,green)
      row.cells.forEach(({value,bold,color,size},j)=>{
        const col=columns[j]
        const y=this.y+h/2+3.4-(value.length-1)*6
        value.forEach((v,k)=>this.s.text(v,col.x,y+12*k,size??10,bold,color,col.left?'start':'end',col.limit))
      })
      this.y+=h
      this.s.line(36,this.y,right,this.y,stroke,.55)
    }
    this.y+=19
  }
  finish() {
    this.pages.forEach((page,i)=>{
      page.line(36,785,right,785)
      page.text(this.title+' · '+this.art.brand,36,805,9,false,muted,'start',390)
      page.text('Seite '+(i+1)+' von '+this.pages.length,right,805,9,true,green,'end')
    })
    return this.pages
  }
}

function standings(book:Report,title:string,players:Map<string,Player>,rows:RankingRow[],method:ScoringMode,teamNames?:string[]) {
  const columns:Column[]=[
    {title:'#',x:65,limit:24},{title:teamNames?'Mannschaft':'Spieler',x:77,limit:148,left:true},
    {title:method==='encounters'?'Beg.':'Sp.',x:260,limit:31},{title:'S',x:296,limit:31},{title:'N',x:332,limit:31},
    {title:'Tore',x:402,limit:63},{title:'Diff.',x:440,limit:32},{title:'Siege %',x:493,limit:47},
    {title:scoringLabel(method),x:551,limit:53},
  ]
  if (method==='winRate') columns.splice(7,1)
  if (method==='goalDifference') columns.splice(6,1)
  book.table(title,columns,rows.map((r,i)=>{
    const top=r.rank===1 && !!r.played
    const name=teamNames?.[i] ?? displayName(players.get(r.id)!)
    return {highlight:top,cells:[
      cell(r.played||teamNames?r.rank:'–',true,top?green:muted),
      {value:lines(name,148,10,top),bold:top},
      cell(r.played),cell(r.wins),cell(r.losses),cell(r.goalsFor+':'+r.goalsAgainst),
      ...(method==='goalDifference'?[]:[cell(scoringText(r,'goalDifference'))]),
      ...(method==='winRate'?[]:[cell(scoringText(r,'winRate'))]),
      cell(teamNames?3*r.wins:scoringText(r,method),true,green),
    ]}
  }),11,true)
}

export function rankingSheets(art:Art,players:Map<string,Player>,subject:string,filter:string,
    rows:RankingRow[],method:ScoringMode) {
  const book=new Report(art,'Rangliste',subject,filter+' · '+scoringName(method)+' · '+rows.length+' Spieler')
  standings(book,method==='encounters'?'Begegnungen':'Platzierungen',players,rows,method)
  book.note((method==='encounters'?'Beg. = Begegnungen':'Sp. = Spiele')+'    ·    S = Siege    ·    N = Niederlagen    ·    Diff. = Tordifferenz')
  return book.finish()
}

function gameTable(book:Report,players:Map<string,Player>,games:PrintGame[],resultsOnly:boolean) {
  const columns:Column[]=[
    {title:'Nr.',x:44,limit:34,left:true},{title:'Phase / Datum',x:83,limit:82,left:true},
    {title:'Team A',x:173,limit:139,left:true},{title:'Ergebnis',x:401,limit:78},
    {title:'Team B',x:414,limit:138,left:true}
  ]
  const rows=games.filter(g=>!resultsOnly||g.match.score).map(g=>{
    const score=g.match.score
    const date=g.date.split('-').reverse().join('.')
    function side(ids:string[],winner:boolean) {
      const names=ids.flatMap(id=>lines(displayName(players.get(id)!),137,10,winner))
      return {value:names,bold:winner}
    }
    const writable=g.state==='pending'||g.state==='postponed'
    const result=score ? {value:[score.join(' : ')],bold:true,color:green,size:12} :
      {value:writable?['____ : ____',g.status]:[g.status],color:muted,size:8.5}
    return {cells:[cell(g.number,false,muted),{value:[g.stage,date],size:9,color:muted},
      side(g.match.a,score?.[0]===5),result,side(g.match.b,score?.[1]===5)]}
  })
  if (!rows.length) book.note(resultsOnly?'Noch keine Ergebnisse.':'Noch keine Spiele geplant.')
  else book.table(resultsOnly?'Ergebnisse':'Spiele und Ergebnisse',columns,rows,7)
}

export function tournamentSheets(art:Art,players:Map<string,Player>,t:Tournament,
    stats:ReturnType<typeof printTournament>,resultsOnly:boolean,table?:{method:ScoringMode,rows:RankingRow[]}) {
  const {games,played,goals,open,groups,winner}=stats
  const subtitle=[prettyDate(t.date),t.finished?'Beendet':'Zwischenstand',t.players.length+' Teilnehmer',
    played+' gespielt',open+' offen',goals+' Tore'].join(' · ')
  const book=new Report(art,'Turnierbogen',t.name,subtitle)
  const team=(ids:string[])=>ids.map(id=>displayName(players.get(id)!)).join(' & ')
  if (winner) book.note('Turniersieg · '+team(winner),true)
  gameTable(book,players,games,resultsOnly)
  if (table) {
    for (const {name,rows} of groups) {
      standings(book,name,players,rows.map((r,i)=>({...r,id:r.ids[0],rating:r.points,rank:i+1})),
        'points',rows.map(r=>team(r.ids)))
    }
    if (table.rows.length) standings(book,'Spielerwertung · '+scoringName(table.method),players,table.rows,table.method)
  }
  return book.finish()
}
