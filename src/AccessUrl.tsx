import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Select } from './ui'

async function networkAddresses(adminQr = false): Promise<{origins:string[],preferredOrigin?:string}> {
  const result = await fetch('/api/network',{
    cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:adminQr ? {'X-Kickerboard-Admin-QR':'1'} : undefined,
  })
  if (!result.ok) throw new Error('Netzwerkadressen konnten nicht geladen werden.')
  return result.json()
}

// Keep the external protocol and port when the browser is behind a reverse proxy.
function externalOrigin(hostname:string) {
  const url = new URL(location.origin)
  url.hostname = hostname
  return url.origin
}

export async function shareAddresses() : Promise<string[]> {
  const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  const {origins:addresses,preferredOrigin} = await networkAddresses()
  if (!local) {
    if (!preferredOrigin) return [location.origin]
    return [...new Set([externalOrigin(new URL(preferredOrigin).hostname),location.origin])]
  }
  if (!addresses.length && location.protocol==='https:') {
    throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN und starte ihn neu.')
  }
  return addresses.length ? addresses : [location.origin]
}

export async function shareAdminAddresses(): Promise<string[]> {
  const {origins,preferredOrigin} = await networkAddresses(true)
  const loopback = (host:string) => host === 'localhost' || host.endsWith('.localhost') ||
    host === '[::1]' || /^(127|0)\.\d+\.\d+\.\d+$/.test(host)
  const local = loopback(location.hostname)
  const choices = new Set<string>()
  function add(origin:string) {
    const url = new URL(origin)
    if (loopback(url.hostname) || !['http:','https:'].includes(url.protocol)) return
    // An HTTP backend cannot vouch for TLS coverage of its LAN interfaces.
    // Keep only the preferred name and the current address at the HTTPS proxy.
    if (location.protocol === 'https:' && url.protocol === 'http:') {
      if (origin === preferredOrigin) choices.add(externalOrigin(url.hostname))
      return
    }
    choices.add(local || url.protocol !== location.protocol ? url.origin : externalOrigin(url.hostname))
  }
  if (preferredOrigin) add(preferredOrigin)
  if (!local) choices.add(location.origin)
  origins.forEach(add)
  if (!choices.size) throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN.')
  return [...choices]
}

export function AddressPicker({addresses,origin,onChange,title}:{
  addresses:string[], origin:string, onChange:(value:string)=>void, title:string
}) {
  if (addresses.length < 2) return null
  return <label className="field">Adresse im gemeinsamen Netzwerk
    <Select label={'Netzwerkadresse für '+title} value={origin} onChange={onChange}>
      {addresses.map(address=><option key={address} value={address}>{address}</option>)}
    </Select>
  </label>
}

export function AccessUrl({url,title}:{url:string,title:string}) {
  const field = useRef<HTMLInputElement>(null)
  const [copied,setCopied] = useState(false)
  const [manual,setManual] = useState(false)
  return <>
    <div className="inline-form">
      <input ref={field} aria-label={title} readOnly value={url} onFocus={e=>e.target.select()}/>
      <button type="button" className="btn outline" onClick={async()=>{
        try {
          await navigator.clipboard.writeText(url)
          setCopied(true)
          setManual(false)
        } catch {
          field.current?.focus()
          field.current?.select()
          setManual(true)
        }
      }}>{copied ? <Check size={16}/> : <Copy size={16}/>}{copied ? 'Kopiert' : 'Kopieren'}</button>
    </div>
    {manual && <p className="hint small" role="status">Bitte kopiere den markierten Link manuell.</p>}
  </>
}
