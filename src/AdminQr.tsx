import { useEffect, useRef, useState } from 'react'
import { ChevronRight, QrCode, ShieldAlert } from 'lucide-react'
import { AddressPicker, shareAddresses } from './AccessUrl'
import { LoginCard } from './LoginCard'
import { Dialog, useApp } from './ui'

// Only a tab that just logged in with the startup URL can reuse its fragment.
// Never put it in session data, browser storage or a QR service URL.
let recentKey = ''
let timer:number | undefined
export function forgetAdminKey() {
  recentKey = ''
  window.clearTimeout(timer)
  window.removeEventListener('pagehide', forgetAdminKey)
}
export function rememberAdminLogin(key:string) {
  forgetAdminKey()
  recentKey = key
  timer = window.setTimeout(forgetAdminKey, 5 * 60_000)
  window.addEventListener('pagehide', forgetAdminKey)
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
  const [addresses,setAddresses] = useState<string[]>([])
  const [origin,setOrigin] = useState('')
  const [key,setKey] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const [paste,setPaste] = useState(!recentKey)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const owner = session.admin && !session.playerId

  useEffect(()=>{
    // Hide an unattended code. This does not revoke a saved copy.
    const hide = () => { if (document.hidden) close() }
    document.addEventListener('visibilitychange',hide)
    const timeout = window.setTimeout(close, 5 * 60_000)
    return () => {
      document.removeEventListener('visibilitychange',hide)
      window.clearTimeout(timeout)
    }
  },[])

  async function reveal() {
    if (!owner || busy) return
    setError('')
    const input = field.current
    let value = recentKey
    if (input) {
      // Only accept the startup URL. Never follow or encode a pasted origin.
      const url = URL.canParse(input.value.trim()) ? new URL(input.value.trim()) : null
      const match = url && /^#admin\/([a-zA-Z0-9_-]{32,100})$/.exec(url.hash)
      if (!url || !match || !['http:','https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search) {
        setError('Füge den vollständigen geheimen Admin-Link aus dem Startfenster ein.')
        return
      }
      if (url.origin !== location.origin && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
        setError('Verwende den Admin-Link dieses Servers aus dem Startfenster.')
        return
      }
      value = match[1]
    }
    if (!value) {
      setPaste(true)
      return
    }
    setBusy(true)
    try {
      const networks = await shareAddresses()
      if (['localhost','127.0.0.1','[::1]'].includes(new URL(networks[0]).hostname)) {
        throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN.')
      }
      if (input) {
        const response = await fetch('/api/auth/admin',{
          method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(10000),
          body:JSON.stringify({key:value,verifyOnly:true})
        })
        if (!response.ok) throw new Error((await response.json()).error)
        input.value = ''
      }
      forgetAdminKey()
      setAddresses(networks)
      setOrigin(networks[0])
      setKey(value)
    } catch (e) {
      setError(e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)
        ? e.message : 'Bitte prüfe die Verbindung und versuche es erneut.')
    } finally {setBusy(false)}
  }

  if (!owner) return null
  return <Dialog title="Admin-QR-Code">
    <div className="admin-qr">
      <div className="admin-qr-warning">
        <ShieldAlert size={20}/>
        <div><strong>Geheimer Zugang zur Hauptleitung</strong>
          <p>Wer diesen Code scannt, erhält vollen Admin-Zugriff. Er bleibt gültig, bis du den Admin-Schlüssel wechselst.</p>
        </div>
      </div>
      {key ? <>
        <AddressPicker addresses={addresses} origin={origin} onChange={setOrigin} title="Admin-QR-Code"/>
        {addresses.length === 1 && <p className="hint small">Server im Netzwerk <strong>{origin}</strong></p>}
        <LoginCard key={origin} kind="owner" url={origin+'/#admin/'+key} name="Admin" expiresAt={null}/>
        <p className="hint small">Nur für deine eigenen Geräte. Bewahre die PNG-Datei wie ein Passwort auf.</p>
      </> : <>
        <p className="hint">Scanne den Code mit deinem zweiten Gerät im selben Netzwerk. Für Mitspieler erstellst du einen persönlichen Admin-Link im Spielerprofil.</p>
        {paste && <label className="field">Geheimer Admin-Link
          <input ref={field} type="password" autoComplete="off" spellCheck={false} placeholder="Link aus dem Startfenster einfügen"/>
        </label>}
        {error && <p className="alert" role="alert">{error}</p>}
        <button type="button" className="btn primary" disabled={busy} onClick={reveal}>
          <QrCode size={18}/>{busy ? 'Wird vorbereitet …' : 'QR-Code anzeigen'}
        </button>
      </>}
    </div>
  </Dialog>
}
