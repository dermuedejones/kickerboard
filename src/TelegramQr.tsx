import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, QrCode, ShieldCheck } from 'lucide-react'
import qrcode from 'qrcode-generator'

type Props = {
  kind:'admin'|'group'|'player'
  tournamentId?:string
  busy:boolean
  option:ReactNode
  children:ReactNode
  finish:(id:string,confirm:boolean,expired:()=>void)=>Promise<boolean>
}
type Ticket = {id:string,url:string,image:string,expiresAt:number}
type Claim = {name:string,digits:string}

function request(body:object,keepalive=false) {
  return fetch('/api/telegram/qr',{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
    body:JSON.stringify(body),keepalive,signal:AbortSignal.timeout(12000),
  })
}
function revoke(id:string) {
  // The dialog may already be gone. The server also expires unused codes.
  void request({action:'cancel',id},true).catch(()=>{})
}

export function TelegramQr({kind,tournamentId,busy,option,children,finish}:Props) {
  const [ticket,setTicket]=useState<Ticket>()
  const [claim,setClaim]=useState<Claim>()
  const [expired,setExpired]=useState(false)
  const [creating,setCreating]=useState(false)
  const [error,setError]=useState('')
  const active=useRef<{id?:string}|null>(null)
  const panel=useRef<HTMLDivElement>(null)

  useEffect(()=>{
    // Keep the link and approval controls visible in the short mobile dialog.
    panel.current?.scrollIntoView({block:'nearest'})
  },[ticket,claim])

  function reset(expired=false) {
    active.current=null
    setTicket(undefined)
    setClaim(undefined)
    setCreating(false)
    setExpired(expired)
    setError('')
  }
  useEffect(()=>{
    const release=()=>{
      if (active.current?.id) revoke(active.current.id)
      active.current=null
    }
    const leave=()=>{release();reset()}
    window.addEventListener('pagehide',leave)
    return ()=>{window.removeEventListener('pagehide',leave);release()}
  },[])

  async function create() {
    if (busy || active.current) return
    const attempt:{id?:string}={}
    active.current=attempt
    setCreating(true)
    setError('')
    setExpired(false)
    try {
      const response=await request({action:'create',kind,tournamentId})
      const data=await response.json()
      if (active.current!==attempt) {
        if (response.ok) revoke(data.id)
        return
      }
      if (!response.ok) {
        reset(response.status===410)
        if (response.status!==410) setError(data.error || 'QR-Code konnte nicht erstellt werden.')
        return
      }
      const {id,url,expiresAt}=data
      attempt.id=id
      if (new URL(url).origin!=='https://t.me') throw new Error()
      // Generate the image locally. The short-lived link never goes to a QR service.
      const qr=qrcode(0,'M')
      qr.addData(url,'Byte')
      qr.make()
      setTicket({id,url,expiresAt,image:qr.createDataURL(6,24)})
      setCreating(false)
    } catch {
      if (active.current!==attempt) return
      if (attempt.id) revoke(attempt.id)
      reset()
      setError('QR-Code konnte nicht erstellt werden. Bitte versuche es erneut.')
    }
  }

  useEffect(()=>{
    if (!ticket || busy) return
    const {id,expiresAt}=ticket
    const timeout=window.setTimeout(()=>reset(true),Math.max(0,expiresAt-Date.now()))
    let checking=false
    let stopped=false
    const poll=window.setInterval(async()=>{
      if (document.hidden || checking || active.current?.id!==id || Date.now()>=expiresAt) return
      checking=true
      try {
        const response=await request({action:'check',id})
        const data=await response.json()
        if (stopped || active.current?.id!==id) return
        if (response.status===410) return reset(true)
        if (!response.ok) return setError(data.error || 'Telegram ist gerade nicht erreichbar.')
        setError('')
        if (data.name && /^\d{6}$/.test(data.digits)) {
          setClaim({name:data.name,digits:data.digits})
          clearInterval(poll)
        }
      } catch {
        if (!stopped && active.current?.id===id) setError('Verbindung unterbrochen. Wir versuchen es erneut.')
      } finally {checking=false}
    },2000)
    return ()=>{stopped=true; clearInterval(poll); clearTimeout(timeout)}
  },[ticket,busy])

  async function complete(confirm:boolean) {
    if (!ticket || busy || (confirm && !claim)) return
    if (Date.now()>=ticket.expiresAt) return reset(true)
    if (await finish(ticket.id,confirm,()=>reset(true))) reset()
  }
  if (!ticket) return <>
    {expired && <p className="alert" role="status">QR-Code abgelaufen.</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    <button className="btn primary" type="button" disabled={busy || creating || (kind==='group' && !tournamentId)} onClick={create}>
      <QrCode size={18}/>{creating?'Wird erstellt …':expired?'Neuen QR-Code erstellen':'QR-Code erstellen'}
    </button>
    {!creating && <><div className="tg-or">oder mit Code verbinden</div>{children}</>}
  </>
  return <div className="tg-qr" ref={panel}>
    {claim ? <>
      <div className="tg-qr-check" role="status">
        <ShieldCheck size={23}/>
        <small>{kind==='group'?'Telegram-Gruppe':kind==='admin'?'Telegram-Konto für die Turnierleitung':'Dein Telegram-Konto'}</small>
        <strong><bdi>{claim.name}</bdi></strong>
        <div className="tg-qr-digits">{claim.digits}</div>
      </div>
      <p>Prüfe den Namen und vergleiche die sechs Ziffern mit der Prüfnummer des Bots in Telegram. Bestätige nur, wenn beides stimmt.</p>
    </> : <>
      <p>Scanne den QR-Code oder öffne den Link auf diesem Gerät. {kind==='group'
        ? 'Wähle als Gruppenadmin die gewünschte Telegram-Gruppe aus.'
        : 'Starte den Bot in deinem privaten Chat.'}</p>
      <img src={ticket.image} alt="Telegram-QR-Code"/>
      <a className="btn outline" href={ticket.url} target="_blank" rel="noopener noreferrer">In Telegram öffnen<ArrowUpRight size={16}/></a>
      <strong role="status">Warte auf Telegram …</strong>
    </>}
    <small>Gültig bis {new Date(ticket.expiresAt).toLocaleTimeString('de-DE')} Uhr</small>
    {error && <p className="alert" role="alert">{error}</p>}
    {option}
    {claim && <button className="btn primary" type="button" disabled={busy} onClick={()=>complete(true)}>
      <Check size={17}/>Verbindung bestätigen
    </button>}
    <button className="text-button delete" type="button" disabled={busy} onClick={()=>complete(false)}>QR-Code abbrechen</button>
  </div>
}
