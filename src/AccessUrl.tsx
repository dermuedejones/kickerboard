import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Select } from './ui'

export async function shareAddresses() : Promise<string[]> {
  if (!['localhost','127.0.0.1','[::1]'].includes(location.hostname)) return [location.origin]
  const result = await fetch('/api/network',{signal:AbortSignal.timeout(10000)})
  if (!result.ok) throw new Error('Netzwerkadressen konnten nicht geladen werden.')
  const addresses:string[] = (await result.json()).origins
  if (!addresses.length && location.protocol==='https:') {
    throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN und starte ihn neu.')
  }
  return addresses.length ? addresses : [location.origin]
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
