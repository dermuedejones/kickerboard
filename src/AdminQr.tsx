import { useEffect, useState } from 'react'
import { Ban, ChevronRight, QrCode, ShieldAlert } from 'lucide-react'
import { shareAdminAddresses } from './AccessUrl'
import { LoginCard } from './LoginCard'
import { Dialog, Select, useApp } from './ui'

type OwnerCode = { id:string, token:string, fromQr:boolean }

async function request<T>(action:string, body:object, signal?:AbortSignal):Promise<T> {
  const timeout = AbortSignal.timeout(10000)
  const response = await fetch('/api/auth/'+action,{
    method:'POST', cache:'no-store', headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body), signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Der QR-Code ist nicht verfügbar.')
  return data
}

function message(error:unknown) {
  return error instanceof Error && !(error instanceof TypeError || error instanceof DOMException)
    ? error.message : 'Bitte prüfe die Verbindung zum Server.'
}

export function AdminQrButton() {
  const {show} = useApp()
  return <button type="button" className="branding-settings admin-qr-open" aria-haspopup="dialog"
    aria-label="Admin-QR-Code" onClick={()=>show(<AdminQr/>)}>
    <QrCode size={25}/>
    <span>Admin-QR-Code<small>Hauptleitung auf einem weiteren Gerät</small></span><ChevronRight size={18}/>
  </button>
}

function AdminQr() {
  const {session,close} = useApp()
  const owner = session.admin && !session.playerId
  const [addresses,setAddresses] = useState<string[]>([])
  const [origin,setOrigin] = useState('')
  const [code,setCode] = useState<OwnerCode>()
  const [error,setError] = useState('')
  const [attempt,setAttempt] = useState(0)
  const [confirming,setConfirming] = useState(false)
  const [revoking,setRevoking] = useState(false)
  const [revoked,setRevoked] = useState(false)

  useEffect(()=>{
    // Hide an unattended code without revoking saved copies.
    const hide = () => { if (document.hidden) close() }
    document.addEventListener('visibilitychange',hide)
    const timeout = window.setTimeout(close, 5 * 60_000)
    return () => {
      document.removeEventListener('visibilitychange',hide)
      window.clearTimeout(timeout)
    }
  },[])

  useEffect(()=>{
    if (!owner) return
    const controller = new AbortController()
    const {signal} = controller
    async function load() {
      setError('')
      setRevoked(false)
      setConfirming(false)
      try {
        const current = await request<OwnerCode>('owner-qr',{},signal)
        if (signal.aborted) return
        setCode(current)
        // Keep revocation available even if no network address can be shared.
        const choices = await shareAdminAddresses()
        if (signal.aborted) return
        setAddresses(choices)
        setOrigin(choices[0])
      } catch (e) {
        if (!signal.aborted) setError(message(e))
      }
    }
    void load()
    return () => controller.abort()
  },[owner,attempt])

  function clearCode() {
    setCode(undefined)
    setOrigin('')
    setAddresses([])
    setError('')
    setConfirming(false)
    setRevoked(true)
  }

  // A different admin device can revoke this code while it is on screen.
  // Read only its status here, so polling never issues a replacement.
  useEffect(()=>{
    if (!code || !owner || revoking) return
    const controller = new AbortController()
    const {signal} = controller
    let timer:number
    async function check() {
      try {
        const state = await request<{id:string|null}>('owner-qr',{statusOnly:true},signal)
        if (signal.aborted) return
        if (state.id !== code?.id) return clearCode()
      } catch { /* The regular session check handles logout and loss of connectivity. */ }
      if (!signal.aborted) timer = window.setTimeout(check,5000)
    }
    timer = window.setTimeout(check,5000)
    return () => { controller.abort(); window.clearTimeout(timer) }
  },[code,owner,revoking])

  async function revoke() {
    if (!code || revoking) return
    setRevoking(true)
    setError('')
    try {
      await request('revoke-owner-qr',{id:code.id})
      if (code.fromQr) close()
      else clearCode()
    } catch (e) { setError(message(e)) }
    finally { setRevoking(false) }
  }

  if (!owner) return null
  return <Dialog title="Admin-QR-Code">
    <div className="admin-qr">
      {revoked ? <>
        <p role="status">Dieser QR-Code wurde widerrufen. Gespeicherte Kopien sind ungültig.</p>
        <button type="button" className="btn primary" onClick={()=>setAttempt(n=>n+1)}>
          <QrCode size={18}/>Neuen QR-Code erstellen
        </button>
      </> : confirming && code ? <>
        <div className="admin-qr-warning">
          <ShieldAlert size={20}/>
          <div><strong>QR-Code für alle Adressen widerrufen?</strong>
            <p>Alle Kopien dieses Codes werden ungültig. Geräte, die sich damit angemeldet haben, werden abgemeldet.</p>
            {code.fromQr && <p><strong>Auch dieses Gerät wird abgemeldet.</strong> Halte den ursprünglichen Admin-Link bereit.</p>}
          </div>
        </div>
        <p className="hint small">Der ursprüngliche Admin-Link und ältere QR-Codes mit diesem Link bleiben gültig. Auf dem Server zeigt <code>kb admin-url</code> den Link an.</p>
        <div className="actions">
          <button type="button" className="btn quiet" disabled={revoking} onClick={()=>{
            setConfirming(false)
            setError('')
            if (!origin) setAttempt(n=>n+1)
          }}>Abbrechen</button>
          <button type="button" className="btn danger" disabled={revoking} onClick={revoke}>Jetzt widerrufen</button>
        </div>
      </> : <>
        <div className="admin-qr-warning">
          <ShieldAlert size={20}/>
          <div><strong>Vollzugriff auf die Hauptleitung</strong>
            <p>Nur für deine eigenen Geräte. Der Code bleibt bis zum Widerruf gültig.</p>
          </div>
        </div>
        {code && origin ? <>
          <label className="field">Adresse für diesen QR-Code
            <Select value={origin} onChange={setOrigin} label="Netzwerkadresse für Admin-QR-Code">
              {addresses.map(address=><option key={address} value={address}>{address}</option>)}
            </Select>
          </label>
          <LoginCard key={code.id+origin} kind="owner" url={origin+'/#adminqr/'+code.token} name="Admin" expiresAt={null}/>
        </> : !error && <p className="hint" role="status">QR-Code wird vorbereitet …</p>}
        {code && <button type="button" className="btn outline" onClick={()=>{setError('');setConfirming(true)}}>
          <Ban size={17}/>QR-Code widerrufen
        </button>}
      </>}
      {error && <p className="alert" role="alert">{error}</p>}
      {error && !confirming && <button type="button" className="btn outline" onClick={()=>setAttempt(n=>n+1)}>Erneut versuchen</button>}
    </div>
  </Dialog>
}
