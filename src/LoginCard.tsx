import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import type { LoginKind } from './loginQr'
import { useApp } from './ui'
import './playerLink.css'

export function LoginCard({url,name,expiresAt,kind='player'}:{
  url:string,name:string,expiresAt:number|null,kind?:LoginKind
}) {
  const {branding} = useApp()
  const [image,setImage] = useState('')
  const [error,setError] = useState(false)
  useEffect(()=>{
    let cancelled = false
    import('./loginQr').then(module=>module.loginQr(url,name,expiresAt,branding,kind))
      .then(png=>{if (!cancelled) setImage(png)})
      .catch(()=>{if (!cancelled) setError(true)})
    return ()=>{cancelled=true}
  },[url,name,expiresAt,branding,kind])

  function download() {
    const link = document.createElement('a')
    link.href = image
    link.download = 'Kickerboard-'+(kind === 'invite' ? 'Admin-' : '')+name.replace(/[^\p{L}\p{M}\p{N}_-]+/gu,'-')+'.png'
    link.click()
  }
  if (error) return <p className="alert" role="alert">QR-Code konnte nicht erstellt werden. Bitte versuche es erneut.</p>
  return <div className="login-card">
    {image ? <img className="login-qr" src={image} alt={kind === 'game' ? 'QR-Code zum Spiel' : kind === 'owner' ? 'QR-Code für die Hauptleitung' : (kind === 'invite' ? 'Admin-QR-Code für ' : 'Anmelde-QR-Code für ')+name}/> :
      <p className="qr-wait" role="status">QR-Code wird erstellt …</p>}
    <button className="btn primary" type="button" disabled={!image} onClick={download}><Download size={17}/>QR-Code speichern</button>
  </div>
}
