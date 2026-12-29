import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Printer, Shuffle, Undo2, ZoomIn, ZoomOut } from 'lucide-react'
import { Dialog, games, Select, useApp } from './ui'
import { noFilter, playerStats } from './playerStats'
import { demoId, today } from './seed'
import { displayName } from './policy'
import { canPrint } from './permissions'
import { rankings, scoringFor } from './elo'
import { printGames, printTournament } from './printData'
import { shuffledSayings } from './printSayings'
import type { PrintJob } from './PrintButton'
import { type Art, type Sheet, prepareArt, width, height } from './printPage'
import { certificate, filterText, resultSheet } from './printSingles'
import { rankingSheets, tournamentSheets } from './printTables'
import './printPreview.css'

const titles={certificate:'Spielerzertifikat',ranking:'Rangliste',match:'Spielergebnis',tournament:'Turnierbogen'}

function Paper({sheet,label}:{sheet:Sheet,label:string}) {
  return <svg className="print-paper" role="img" aria-label={label} viewBox={'0 0 '+width+' '+height}
    xmlns="http://www.w3.org/2000/svg">
    {sheet.marks.map((m,i)=>{
      switch (m.kind) {
        case 'line': return <line key={i} x1={m.x} x2={m.x2} y1={m.y} y2={m.y2} stroke={m.color} strokeWidth={m.weight}/>
        case 'rect': return <rect key={i} x={m.x} y={m.y} width={m.w} height={m.h} fill={m.color}/>
        case 'circle': return <circle key={i} cx={m.x} cy={m.y} r={m.r} fill={m.color}/>
        case 'image': return <image key={i} href={m.src} x={m.x} y={m.y} width={m.w} height={m.w}/>
        case 'path': return <path key={i} d={m.d} fill={m.color}/>
        case 'text': return <text key={i} x={m.x} y={m.y} fill={m.color}
          fontSize={m.size} fontWeight={m.bold?800:500}>{m.value}</text>
      }
    })}
  </svg>
}

function Preview({pages,title,filename,children}:{pages:Sheet[],title:string,filename:string,children:React.ReactNode}) {
  const {branding}=useApp()
  const [position,setPosition]=useState(0)
  const [zoom,setZoom]=useState(false)
  const [saving,setSaving]=useState(false)
  const [failed,setFailed]=useState(false)
  const [printing,setPrinting]=useState(false)
  const canvas=useRef<HTMLDivElement>(null)
  const index=Math.min(position,pages.length-1)
  useEffect(()=>{
    // Only mount all pages while printing, including Ctrl+P. Put them outside
    // the modal so neither the app nor the preview controls enter the printout.
    const before=()=>flushSync(()=>setPrinting(true))
    const after=()=>setPrinting(false)
    window.addEventListener('beforeprint',before)
    window.addEventListener('afterprint',after)
    return ()=>{
      window.removeEventListener('beforeprint',before)
      window.removeEventListener('afterprint',after)
    }
  },[])
  useEffect(()=>{setPosition(0)},[pages.length])
  useEffect(()=>{canvas.current?.scrollTo(0,0)},[index,zoom])

  async function download() {
    setSaving(true)
    setFailed(false)
    try {
      const {makePdf}=await import('./printPdf')
      // The session poll can revoke a grant while the PDF code is loading
      // or a document is being assembled. Never export a dismissed preview.
      if (!canvas.current) return
      const pdf=await makePdf(pages,title,branding.title)
      if (!canvas.current) return
      const url=URL.createObjectURL(pdf)
      const a=document.createElement('a')
      a.href=url
      a.download=filename.replace(/[^\p{L}\p{N}._]+/gu,'-').slice(0,120)+'-'+today()+'.pdf'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(()=>URL.revokeObjectURL(url),60000)
    } catch {setFailed(true)}
    finally {setSaving(false)}
  }
  return <div className="print-layout">
    <div className="print-view">
      <div className="print-canvas" ref={canvas} data-zoom={zoom}>
        <Paper sheet={pages[index]} label={title+' · Seite '+(index+1)}/>
      </div>
      <div className="print-navigation">
        <span>A4 · Hochformat</span>
        <div>
          {pages.length>1 && <button className="icon-btn" aria-label="Vorherige Seite" disabled={!index}
            onClick={()=>setPosition(index-1)}><ChevronLeft size={17}/></button>}
          <span aria-live="polite">Seite {index+1} von {pages.length}</span>
          {pages.length>1 && <button className="icon-btn" aria-label="Nächste Seite" disabled={index>=pages.length-1}
            onClick={()=>setPosition(index+1)}><ChevronRight size={17}/></button>}
        </div>
        <button className="icon-btn" aria-label={zoom?'Ganze Seite':'Vorschau vergrößern'} aria-pressed={zoom}
          onClick={()=>setZoom(!zoom)}>{zoom?<ZoomOut size={18}/>:<ZoomIn size={18}/>}</button>
      </div>
    </div>
    <div className="print-side">
      <h3>{title}</h3>
      <fieldset disabled={saving}>{children}</fieldset>
      {failed && <p className="alert" role="alert">PDF konnte nicht erstellt werden. Über „Drucken“ kannst du die Seite auch als PDF sichern.</p>}
      <div className="print-actions">
        <button className="btn primary" disabled={saving} onClick={()=>window.print()}><Printer size={17}/>Drucken</button>
        <button className="btn outline" disabled={saving} aria-busy={saving} onClick={download}>
          <Download size={17}/>{saving?'PDF wird erstellt …':'PDF herunterladen'}
        </button>
      </div>
    </div>
    {printing && createPortal(<div className="print-output">
      {pages.map((page,i)=><Paper key={i} sheet={page} label={title}/>)}
    </div>,document.body)}
  </div>
}

type CertJob=Extract<PrintJob,{kind:'certificate'}>
function CertificatePreview({job,art}:{job:CertJob,art:Art}) {
  const {data,players}=useApp()
  const person=players.get(job.playerId)!
  const cups=data.tournaments.filter(t=>t.players.includes(person.id))
  const initial=job.tournamentId ?? (cups.length===1 && cups[0].id===demoId?demoId:'')
  const [scope,setScope]=useState(initial)
  const [filter,setFilter]=useState(job.filter??noFilter)
  const [deck,setDeck]=useState(()=>shuffledSayings())
  const [position,setPosition]=useState(0)
  const selected=cups.find(t=>t.id===scope)
  const scopeName=selected?.name??'Gesamtwertung'
  const stats=useMemo(()=>playerStats(data,person.id,scope,filter),[data,person.id,scope,filter])
  const saying=deck[position]
  const pages=useMemo(()=>certificate(art,person,scopeName,filter,stats,saying),[art,person,scopeName,filter,stats,saying])
  function shuffle() {
    if (position===deck.length-1) {
      setDeck(shuffledSayings(saying))
      setPosition(0)
    } else setPosition(position+1)
  }
  return <Preview pages={pages} title={titles.certificate} filename={'Spielerzertifikat-'+displayName(person)}>
    <div className="print-setting"><strong>Statistik</strong>
      <Select label="Statistik für Zertifikat" value={scope} onChange={v=>{setScope(v);setFilter(noFilter)}}>
        <option value="">Gesamtwertung</option>
        {cups.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
      </Select>
      {(filter.mode!=='all'||filter.year) && <button className="text-button" onClick={()=>setFilter(noFilter)}>Filter zurücksetzen</button>}
    </div>
    <div className="print-quote">
      <strong>Sinnspruch <small>{position+1} von {deck.length}</small></strong>
      <p aria-live="polite">„{saying}“</p>
      <div>
        <button className="btn outline" onClick={shuffle}><Shuffle size={16}/>Neuer Spruch</button>
        <button className="icon-btn" aria-label="Vorheriger Spruch" title="Vorheriger Spruch" disabled={!position}
          onClick={()=>setPosition(position-1)}><Undo2 size={17}/></button>
      </div>
    </div>
  </Preview>
}

function TournamentPreview({t,art}:{t:Extract<PrintJob,{kind:'tournament'}>['t'],art:Art}) {
  const {data,players,session}=useApp()
  const mayPrintTables=canPrint(session,{kind:'ranking'})
  const [only,setOnly]=useState(false)
  const [include,setInclude]=useState(mayPrintTables)
  const summary=useMemo(()=>printTournament(t),[t])
  const table=useMemo(()=>{
    if (!mayPrintTables || !include) return
    const {method,settings,encounters}=scoringFor(data.settings,t)
    return {method,rows:rankings(games(t),settings,'all',t.players,method,data.players,encounters)}
  },[mayPrintTables,include,t,data])
  const pages=useMemo(()=>tournamentSheets(art,players,t,summary,only,table),[art,players,t,summary,only,table])
  return <Preview key={String(mayPrintTables)} pages={pages} title={titles.tournament} filename={'Turnierbogen-'+t.name}>
    <p>{t.name}</p>
    <label><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/>Nur Spiele mit Ergebnis</label>
    {mayPrintTables && <label><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/>Tabellen anhängen</label>}
  </Preview>
}

function Document({job,art}:{job:PrintJob,art:Art}) {
  const {data,players}=useApp()
  if (job.kind==='certificate') return <CertificatePreview job={job} art={art}/>
  if (job.kind==='tournament') return <TournamentPreview t={job.t} art={art}/>
  if (job.kind==='match') {
    const game=printGames(job.t).find(g=>g.match.id===job.match.id)
    if (!game?.match.score) return <p>Für dieses Spiel liegt kein Ergebnis vor.</p>
    return <Preview pages={resultSheet(art,players,job.t,game)} title={titles.match} filename={'Spielergebnis-'+job.t.name+'-'+game.number}>
      <p>{job.t.name}</p><p>{game.stage} · Spiel {game.number}</p>
    </Preview>
  }
  const scope=data.tournaments.find(t=>t.id===job.tournamentId)?.name
    ?? (job.filter.year?'Jahresrangliste':'Ewige Rangliste')
  const filter=filterText(job.filter)
  return <Preview pages={rankingSheets(art,players,scope,filter,job.rows,job.method)} title={titles.ranking} filename={'Rangliste-'+scope+'-'+filter}>
    <p>{scope}</p><p>{filter}</p><p>{job.rows.length} Spieler</p>
  </Preview>
}

export default function PrintPreview({job}:{job:PrintJob}) {
  const {session,players,branding,close}=useApp()
  const allowed=canPrint(session,job)
  const [art,setArt]=useState<Art>()
  useEffect(()=>{if (!allowed) close()},[allowed,close])
  useEffect(()=>{
    if (!allowed) return
    let current=true
    const ids=job.kind==='certificate'?[job.playerId]:job.kind==='match'?[...job.match.a,...job.match.b]:[]
    void prepareArt(branding,ids.map(id=>players.get(id)!)).then(result=>{if(current)setArt(result)})
    return ()=>{current=false}
  },[allowed,job,branding,players])
  if (!allowed) return null
  return <Dialog title="Druckvorschau" wide>
    {art?<Document art={art} job={job}/>:<p className="hint">Vorschau wird vorbereitet …</p>}
  </Dialog>
}
