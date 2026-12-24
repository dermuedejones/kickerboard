import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Clock3, Download, Infinity as Forever, Link2Off, QrCode, RefreshCw } from 'lucide-react'
import { AccessUrl, AddressPicker, shareAddresses } from './AccessUrl'
import { displayName } from './policy'
import { Confirm, useApp } from './ui'
import type { Player } from './types'
import './playerLink.css'

type LinkStatus = {active:boolean, expiresAt:number|null}
type Lifetime = '24h' | 'forever'

function requestLink(playerId:string, lifetime:undefined, statusOnly:true):Promise<LinkStatus>
function requestLink(playerId:string, lifetime?:Lifetime):Promise<{token:string|null,expiresAt:number|null}>
async function requestLink(playerId:string, lifetime?:Lifetime, statusOnly=false) {
  const response = await fetch('/api/auth/'+(lifetime?'link':'show-link'),{
    method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(15000),
    body:JSON.stringify({playerId,lifetime,statusOnly})
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error)
  return data
}

function Validity({expiresAt}:{expiresAt:number|null}) {
  return <span className="link-validity">{expiresAt === null
    ? <><Forever size={16}/>Unbegrenzt gültig</>
    : <><Clock3 size={15}/>Gültig bis {new Date(expiresAt).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'})} Uhr</>}
  </span>
}

function LoginCard({url,name,expiresAt}:{url:string,name:string,expiresAt:number|null}) {
  const {branding} = useApp()
  const [image,setImage] = useState('')
  const [error,setError] = useState(false)
  useEffect(()=>{
    let cancelled = false
    import('./loginQr').then(module=>module.loginQr(url,name,expiresAt,branding))
      .then(png=>{if (!cancelled) setImage(png)})
      .catch(()=>{if (!cancelled) setError(true)})
    return ()=>{cancelled=true}
  },[url,name,expiresAt,branding])

  function download() {
    const link = document.createElement('a')
    link.href = image
    link.download = 'Kickerboard-'+name.replace(/[^\p{L}\p{M}\p{N}_-]+/gu,'-')+'.png'
    link.click()
  }
  if (error) return <p className="alert" role="alert">QR-Code konnte nicht erstellt werden. Du kannst den Link kopieren.</p>
  return <div className="login-card">
    {image ? <img className="login-qr" src={image} alt={'Anmelde-QR-Code für '+name}/> :
      <p className="qr-wait" role="status">QR-Code wird erstellt …</p>}
    <button className="btn primary" type="button" disabled={!image} onClick={download}><Download size={17}/>QR-Code speichern</button>
  </div>
}

export function PlayerLink({player,onExpand}:{player:Player,onExpand:(value:boolean)=>void}) {
  const {show,action,close} = useApp()
  const name = displayName(player)
  const [status,setStatus] = useState<LinkStatus|null>(null)
  const [token,setToken] = useState('')
  const [addresses,setAddresses] = useState<string[]>([])
  const [origin,setOrigin] = useState('')
  const [lifetime,setLifetime] = useState<Lifetime>('24h')
  const [replacing,setReplacing] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const panel = useRef<HTMLElement>(null)
  const url = token && origin+'/#zugang/'+token
  const mounted = useRef(false)

  useEffect(()=>{
    mounted.current = true
    requestLink(player.id,undefined,true).then(data=>{
      if (mounted.current) setStatus(data)
    }).catch(()=>{if (mounted.current) setError('Zugangsstatus konnte nicht geladen werden. Öffne das Profil erneut.')})
    return ()=>{mounted.current=false}
  },[player.id])

  useEffect(()=>{
    if (!status?.expiresAt) return
    const timeout = setTimeout(()=>{
      setToken('')
      onExpand(false)
      setStatus({active:false,expiresAt:null})
      setReplacing(false)
      setError('Der Zugangslink ist abgelaufen. Du kannst einen neuen erstellen.')
    },status.expiresAt-Date.now())
    return ()=>clearTimeout(timeout)
  },[status,onExpand])

  useEffect(()=>{
    if (token) {
      panel.current?.closest('dialog')?.scrollTo(0,0)
      panel.current?.focus({preventScroll:true})
    }
  },[token])

  async function open(create:boolean) {
    setBusy(true)
    setError('')
    try {
      const origins = await shareAddresses()
      if (!mounted.current) return
      const data = await requestLink(player.id,create?lifetime:undefined)
      if (!mounted.current) return
      setStatus({active:!!data.token,expiresAt:data.expiresAt})
      if (!data.token) {
        setError('Dieser Link ist nicht mehr aktiv. Du kannst einen neuen erstellen.')
        return
      }
      setAddresses(origins)
      setOrigin(current=>origins.includes(current) ? current : origins[0])
      setReplacing(false)
      setToken(data.token)
      onExpand(true)
    } catch (e) {
      setError(e instanceof Error && !(e instanceof TypeError || e instanceof DOMException)
        ? e.message : 'Zugangslink nicht verfügbar. Prüfe die Verbindung und öffne das Profil erneut.')
    } finally {setBusy(false)}
  }
  function back(replace=false) {
    setToken('')
    onExpand(false)
    setReplacing(replace)
    setError('')
  }
  function revoke() {
    show(<Confirm title="Zugangslink deaktivieren?" danger label="Deaktivieren"
      text={'Der Link und alle gespeicherten QR-Codes für „'+name+'“ werden ungültig. Eine bestehende Anmeldung bleibt erhalten.'}
      action={()=>action('auth/revoke-link',{playerId:player.id},'Zugangslink deaktiviert')}/>)
  }

  return <section className={'player-link'+(url?' sharing':'')} ref={panel} tabIndex={-1} aria-label="Spielerzugang">
    {url && status ? <>
      <div className="share-person"><h3>{name}</h3><Validity expiresAt={status.expiresAt}/></div>
      <AddressPicker title="Zugangslink" addresses={addresses} origin={origin} onChange={setOrigin}/>
      <LoginCard key={'qr-'+url} url={url} name={name} expiresAt={status.expiresAt}/>
      <AccessUrl key={'link-'+url} url={url} title="Zugangslink"/>
      <p className="hint small">Nur persönlich teilen. Die Anmeldung auf einem anderen Gerät beendet die bisherige Sitzung.</p>
      {['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname) &&
        <p className="alert">Diese Adresse funktioniert nur auf dem Server-PC. Verbinde ihn mit dem WLAN und öffne den QR-Code erneut.</p>}
    </> : <>
      <h3><QrCode size={18}/>Spielerzugang</h3>
      {status && (!status.active || replacing ? <>
        <p className="hint small">{replacing
          ? 'Der neue Link macht den bisherigen Link und seinen QR-Code sofort ungültig.'
          : 'Link und QR-Code erlauben die wiederholte Anmeldung mit diesem Profil.'}</p>
        <div className="segmented" role="group" aria-label="Gültigkeit">
          <button type="button" disabled={busy} aria-pressed={lifetime==='24h'} onClick={()=>setLifetime('24h')}><Clock3 size={16}/>24 Stunden</button>
          <button type="button" disabled={busy} aria-pressed={lifetime==='forever'} onClick={()=>setLifetime('forever')}><Forever size={17}/>Unbegrenzt</button>
        </div>
        <button type="button" className="btn outline link-open" disabled={busy} onClick={()=>open(true)}>
          <QrCode size={17}/>{replacing?'Neuen Link erstellen':'Zugangslink erstellen'}
        </button>
        {replacing && <button type="button" className="text-button" disabled={busy} onClick={()=>back()}>Bisherigen Link behalten</button>}
      </> : <>
        <Validity expiresAt={status.expiresAt}/>
        <button type="button" className="btn outline link-open" disabled={busy} onClick={()=>open(false)}><QrCode size={17}/>QR-Code anzeigen</button>
      </>)}
      {!status && !error && <p className="hint small" role="status">Zugang wird geprüft …</p>}
    </>}
    {error && <p className="alert" role="alert">{error}</p>}
    {status?.active && !replacing && <div className="link-actions">
      <button type="button" className="text-button" disabled={busy} onClick={()=>back(true)}><RefreshCw size={15}/>Link ersetzen</button>
      <button type="button" className="text-button delete" disabled={busy} onClick={revoke}><Link2Off size={16}/>Zugangslink deaktivieren</button>
    </div>}
    {url && <div className="actions">
      <button className="btn quiet" type="button" onClick={()=>back()}><ArrowLeft size={16}/>Zum Profil</button>
      <button className="btn outline" type="button" onClick={close}>Fertig</button>
    </div>}
  </section>
}
