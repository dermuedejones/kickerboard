import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { isTunnelHost, tunnelOrigin, validatedAddresses } from './shareUrls'
import { Select } from './ui'

async function networkAddresses(adminQr = false) {
  const result = await fetch('/api/network',{
    cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:adminQr ? {'X-Kickerboard-Admin-QR':'1'} : undefined,
  })
  if (!result.ok) throw new Error('Netzwerkadressen konnten nicht geladen werden.')
  const {origins,preferredOrigin,vpn}:{origins:string[],preferredOrigin?:string,vpn?:unknown} = await result.json()
  // Never mix the LAN interface list with the gateway addresses explicitly
  // advertised to the logged-in owner by /api/network.
  const allowed = (origin:string) => !isTunnelHost(new URL(origin).hostname)
  return {
    origins:origins.filter(allowed),
    preferredOrigin:preferredOrigin && allowed(preferredOrigin) ? preferredOrigin : undefined,
    vpn:validatedAddresses(vpn),
  }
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
  const {origins,preferredOrigin,vpn} = await networkAddresses(true)
  const loopback = (host:string) => host === 'localhost' || host.endsWith('.localhost') ||
    host === '[::1]' || /^(127|0)\.\d+\.\d+\.\d+$/.test(host)
  const local = loopback(location.hostname)
  const tunnel = isTunnelHost(location.hostname)
  const choices = new Set<string>()
  function add(origin:string) {
    const url = new URL(origin)
    if (isTunnelHost(url.hostname) || loopback(url.hostname) || !['http:','https:'].includes(url.protocol)) return
    // An HTTP backend cannot vouch for TLS coverage of its LAN interfaces.
    // Keep only the preferred name and the current address at the HTTPS proxy.
    if (location.protocol === 'https:' && url.protocol === 'http:') {
      if (origin === preferredOrigin) choices.add(externalOrigin(url.hostname))
      return
    }
    choices.add(local || tunnel || url.protocol !== location.protocol ? url.origin : externalOrigin(url.hostname))
  }
  if (tunnel && (location.origin === tunnelOrigin || location.origin === vpn.dns)) choices.add(location.origin)
  if (tunnel && vpn.lan) {
    // Use the LAN proxy's public address, even when the game runs on :3001.
    add(vpn.lan)
  } else {
    if (preferredOrigin) add(preferredOrigin)
    if (!local && !tunnel) add(location.origin)
    origins.forEach(add)
  }
  if (vpn.dns) choices.add(vpn.dns)
  if (vpn.ip || tunnel) choices.add(tunnelOrigin)
  if (!choices.size) throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN.')
  return [...choices]
}

export function AdminAddressPicker({addresses,origin,onChange,title}:{
  addresses:string[], origin:string, onChange:(value:string)=>void, title:string
}) {
  const invite = title === 'Admin-Link'
  const vpn = isTunnelHost(new URL(origin).hostname)
  return <>
    {(!invite || addresses.length > 1) && <label className="field">{invite ? 'Adresse für die Einladung' : 'Adresse für diesen QR-Code'}
      <Select label={'Netzwerkadresse für '+title} value={origin} onChange={onChange}>
        {addresses.map(address=><option key={address} value={address}>
          {isTunnelHost(new URL(address).hostname) ? 'WireGuard · ' : ''}{address}
        </option>)}
      </Select>
    </label>}
    {vpn && <p className="hint small" role="status">Nur im vertrauten WireGuard-Tunnel verwenden. Bewahre den Admin-Zugang wie ein Passwort auf.{invite && ' Das Spielerprofil muss unter derselben Adresse angemeldet sein.'}</p>}
  </>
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
