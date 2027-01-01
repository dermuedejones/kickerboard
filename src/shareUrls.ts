import { httpHost } from './networkUrls.ts'

export type ShareAddresses = {lan:string|null,dns:string|null,ip:string|null,shared?:string,https?:string}
export type ShareChoice = {label:string,origin:string,tunnel?:boolean,shared?:boolean}
export const tunnelOrigin = 'http://10.77.0.1:18080'

function isTunnelName(hostname:string) {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.home\.arpa$/.test(hostname)
}

export function isTunnelHost(hostname:string) {
  return hostname === '10.77.0.1' || isTunnelName(hostname)
}

// A .home.arpa suffix alone is ordinary home DNS. It does not confirm
// the presence of a Pi2help tunnel or its other endpoints.
export function isTunnelOrigin(value:string, hub:ShareAddresses) {
  return value !== hub.shared && (value === hub.dns || value === hub.ip || value === tunnelOrigin)
}

export const unavailable:ShareAddresses = {lan:null,dns:null,ip:null}

function origin(value:unknown, dns = false) {
  if (typeof value !== 'string' || value.length > 275) return null
  try {
    const url = new URL(value)
    // Only canonical HTTP(S) origins. Never copy credentials, redirects,
    // a path, query or fragment into a link carrying a player token.
    if ((value !== url.origin && value !== url.origin + '/') || !/^https?:$/.test(url.protocol) ||
        url.port === '0' || httpHost(url.hostname) !== url.hostname) return null
    if (dns) return url.protocol === 'http:' && !url.port && isTunnelName(url.hostname) ? url.origin : null
    return isTunnelHost(url.hostname) ? null : url.origin
  } catch { return null }
}

export function validatedAddresses(input:unknown, enabled = true):ShareAddresses {
  if (!input || typeof input !== 'object') return unavailable
  const {lan,dns,ip,shared,https} = input as Record<string,unknown>
  const common = origin(shared,true)
  const tunnel = enabled ? origin(dns,true) : null
  const address = common && (!tunnel || common === tunnel) ? common : undefined
  const secure = address?.replace(/^http:/,'https:')
  return {
    lan:origin(lan),
    // The local hub has checked the exact hostname and port-80 proxy route.
    // A LAN answer remains useful while WireGuard is paused.
    ...(address && {shared:address}),
    ...(secure && (https === secure || https === secure+'/') && {https:secure}),
    dns:tunnel,
    ip:enabled && (ip === tunnelOrigin || ip === tunnelOrigin + '/') ? tunnelOrigin : null,
  }
}

// Prefer the same origin in both networks, preserving HTTPS by default.
// Standalone installations retain their saved preference.
export function shareChoices(current:string, hub:ShareAddresses, local:string[]):ShareChoice[] {
  const {hostname} = new URL(current)
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(hostname)
  const vpn = isTunnelOrigin(current,hub)
  const lan = new Set<string>()
  if (hub.lan) lan.add(hub.lan)
  for (const address of local) {
    if (!isTunnelOrigin(address,hub) && (!loopback || address !== current)) lan.add(address)
  }
  if (!vpn && !loopback && !hub.shared) lan.add(current)
  const dns = hub.dns
  const ip = current === tunnelOrigin ? current : hub.ip
  const standalone = !hub.lan && !hub.ip && !hub.dns && !hub.shared
  const fallback = loopback || (!vpn && standalone) ? [...lan][0] || dns || ip || current : current
  let automatic = hub.shared || fallback
  if (current.startsWith('https:')) {
    const secure = loopback ? hub.https ?? [...lan].find(value=>value.startsWith('https:')) : undefined
    automatic = secure || (fallback.startsWith('https:') ? fallback : current)
  }
  const choices:ShareChoice[] = [{label:'Automatisch',origin:automatic,tunnel:isTunnelOrigin(automatic,hub),
    shared:automatic === hub.shared || automatic === hub.https}]
  if (hub.shared) {
    lan.delete(hub.shared)
    choices.push({label:'LAN + VPN',origin:hub.shared,shared:true})
  }
  if (hub.https) {
    lan.delete(hub.https)
    choices.push({label:'LAN + VPN · HTTPS',origin:hub.https,shared:true})
  }
  for (const origin of lan) choices.push({label:'Heimnetz',origin})
  if (dns && dns !== hub.shared) choices.push({label:'WireGuard · DNS',origin:dns,tunnel:true})
  if (ip) choices.push({label:'WireGuard · IP',origin:ip,tunnel:true})
  return choices
}

// A public QR may point to a tournament or ranking. Authentication fragments
// and private query parameters must never be copied from the address bar.
export function gamePath(url:URL) {
  const hash = /^#(turniere|spieler|ranglisten|(?:turnier|dashboard|ranglisten)\/[\w-]+)$/.test(url.hash) ? url.hash : ''
  return (url.pathname === '/index.html' ? url.pathname : '/') + hash
}
