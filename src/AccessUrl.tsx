import { useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { isTunnelHost, isTunnelOrigin, shareChoices, validatedAddresses, type ShareAddresses } from './shareUrls'
import { Select } from './ui'

async function networkAddresses(kind:'game'|'player'|'owner') {
  const result = await fetch('/api/network',{
    cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:kind === 'owner' ? {'X-Kickerboard-Admin-QR':'1'} :
      kind === 'player' ? {'X-Kickerboard-Player-QR':'1'} : undefined,
  })
  if (!result.ok) throw new Error('Netzwerkadressen konnten nicht geladen werden.')
  const {origins,preferredOrigin,vpn}:{origins:string[],preferredOrigin?:string,vpn?:unknown} = await result.json()
  const hub = validatedAddresses(vpn)
  if (location.protocol === 'https:' && hub.lan?.startsWith('http:')) hub.lan = null
  // Never treat raw gateway interfaces as trusted destinations. An explicitly
  // configured home DNS name still works on a standalone installation.
  const allowed = (origin:string) => !isTunnelHost(new URL(origin).hostname) ||
    (!isTunnelOrigin(origin,hub) && (origin === preferredOrigin || !preferredOrigin && !hub.dns && !hub.ip))
  return {
    origins:origins.filter(allowed),
    preferredOrigin:preferredOrigin && allowed(preferredOrigin) ? preferredOrigin : undefined,
    vpn:hub,
  }
}

// Keep the external protocol and port when the browser is behind a reverse proxy.
function externalOrigin(hostname:string) {
  const url = new URL(location.origin)
  url.hostname = hostname
  return url.origin
}

export async function shareAddresses(hub:ShareAddresses) {
  if (location.origin === hub.shared || isTunnelOrigin(location.origin,hub)) return []
  return localAddresses(await networkAddresses('game'))
}

export async function playerChoices() {
  const info = await networkAddresses('player')
  const hub = info.vpn
  const addresses = hub.shared || isTunnelOrigin(location.origin,hub) ? [] : localAddresses(info)
  return shareChoices(location.origin,hub,addresses)
}

function localAddresses({origins:addresses,preferredOrigin}:Awaited<ReturnType<typeof networkAddresses>>) {
  const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  if (!local) {
    if (!preferredOrigin) return [location.origin]
    return [...new Set([externalOrigin(new URL(preferredOrigin).hostname),location.origin])]
  }
  if (!addresses.length && location.protocol==='https:') {
    throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN und starte ihn neu.')
  }
  return addresses.length ? addresses : [location.origin]
}

export type AdminAddress = {origin:string,tunnel:boolean,shared:boolean}
export async function shareAdminAddresses(): Promise<AdminAddress[]> {
  const {origins,preferredOrigin,vpn} = await networkAddresses('owner')
  const loopback = (host:string) => host === 'localhost' || host.endsWith('.localhost') ||
    host === '[::1]' || /^(127|0)\.\d+\.\d+\.\d+$/.test(host)
  const local = loopback(location.hostname)
  const tunnel = isTunnelOrigin(location.origin,vpn)
  const shared = vpn.shared
  const choices = new Set<string>()
  function add(origin:string) {
    const url = new URL(origin)
    if (isTunnelOrigin(url.origin,vpn) || loopback(url.hostname) || !['http:','https:'].includes(url.protocol)) return
    // An HTTP backend cannot vouch for TLS coverage of its LAN interfaces.
    // Keep only the preferred name and the current address at the HTTPS proxy.
    if (location.protocol === 'https:' && url.protocol === 'http:') {
      if (origin === preferredOrigin) choices.add(externalOrigin(url.hostname))
      return
    }
    choices.add(local || tunnel || shared || url.protocol !== location.protocol ? url.origin : externalOrigin(url.hostname))
  }
  // HTTPS is opt-in. Preserve the active HTTPS login, offering the HTTP
  // route explicitly for guests without the Pi's CA on their device.
  if (location.protocol === 'https:' && shared) {
    if (location.origin === vpn.https) choices.add(vpn.https)
    else if (!local) choices.add(location.origin)
    else if (vpn.https) choices.add(vpn.https)
    else origins.filter(origin=>origin.startsWith('https:')).forEach(add)
    if (!choices.size) throw new Error('Keine HTTPS-Adresse zum sicheren Teilen verfügbar.')
  }
  if (shared) choices.add(shared)
  if (vpn.https) choices.add(vpn.https)
  if (tunnel) choices.add(location.origin)
  if (tunnel || shared) {
    // Keep only verified destinations and never graft port 3001 or a
    // caller-supplied host onto the public Nginx route.
    if (vpn.lan) add(vpn.lan)
    else if (!shared || location.protocol !== 'https:') origins.forEach(add)
  } else {
    if (preferredOrigin) add(preferredOrigin)
    if (!local && !tunnel) add(location.origin)
    origins.forEach(add)
  }
  if (vpn.dns) choices.add(vpn.dns)
  if (vpn.ip) choices.add(vpn.ip)
  if (!choices.size) throw new Error('Keine Netzwerkadresse gefunden. Verbinde den Server mit dem WLAN oder LAN.')
  return [...choices].map(origin=>({origin,tunnel:isTunnelOrigin(origin,vpn),shared:origin === shared || origin === vpn.https}))
}

export function AdminAddressPicker({addresses,origin,onChange,title}:{
  addresses:AdminAddress[], origin:string, onChange:(value:string)=>void, title:string
}) {
  const invite = title === 'Admin-Link'
  const vpn = addresses.some(a=>a.origin === origin && a.tunnel)
  const shared = addresses.some(a=>a.origin === origin && a.shared)
  return <>
    {(!invite || addresses.length > 1) && <label className="field">{invite ? 'Adresse für die Einladung' : 'Adresse für diesen QR-Code'}
      <Select label={'Netzwerkadresse für '+title} value={origin} onChange={onChange}>
        {addresses.map(({origin:address,tunnel,shared})=><option key={address} value={address}>
          {shared ? address.startsWith('https:') ? 'LAN + VPN · HTTPS · ' : 'LAN + VPN · ' : tunnel ? 'WireGuard · ' : ''}{address}
        </option>)}
      </Select>
    </label>}
    {shared && <p className="hint small" role="status">Für das vertraute Heimnetz und WireGuard mit Pi2help-DNS. {origin.startsWith('https:') ?
      'Das Zielgerät muss dem HTTPS-Zertifikat des Pi vertrauen.' : 'Im Heimnetz ist die Verbindung unverschlüsselt.'}
      {invite && ' Das Spielerprofil muss unter derselben Adresse angemeldet sein.'}</p>}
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
