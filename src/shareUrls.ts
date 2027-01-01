import { httpHost } from './networkUrls.ts'

export type ShareAddresses = {lan:string|null,dns:string|null,ip:string|null}
export type ShareChoice = {label:string,origin:string,tunnel?:boolean}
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
  return value === hub.dns || value === hub.ip || value === tunnelOrigin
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
  const {lan,dns,ip} = input as Record<string,unknown>
  return {
    lan:origin(lan),
    dns:enabled ? origin(dns,true) : null,
    ip:enabled && (ip === tunnelOrigin || ip === tunnelOrigin + '/') ? tunnelOrigin : null,
  }
}

// Keep the browser's external origin through a reverse proxy and when the
// hub is unavailable. Standalone installations retain their saved preference.
export function shareChoices(current:string, hub:ShareAddresses, local:string[]):ShareChoice[] {
  const {hostname} = new URL(current)
  const loopback = ['localhost','127.0.0.1','[::1]'].includes(hostname)
  const vpn = isTunnelOrigin(current,hub)
  const lan = new Set<string>()
  if (hub.lan) lan.add(hub.lan)
  for (const address of local) {
    if (!isTunnelOrigin(address,hub) && (!loopback || address !== current)) lan.add(address)
  }
  if (!vpn && !loopback) lan.add(current)
  const dns = hub.dns
  const ip = current === tunnelOrigin ? current : hub.ip
  const standalone = !hub.lan && !hub.ip && !hub.dns
  const automatic = loopback || (!vpn && standalone) ? [...lan][0] || dns || ip || current : current
  const choices:ShareChoice[] = [{label:'Automatisch',origin:automatic,tunnel:isTunnelOrigin(automatic,hub)}]
  for (const origin of lan) choices.push({label:'Heimnetz',origin})
  if (dns) choices.push({label:'WireGuard · DNS',origin:dns,tunnel:true})
  if (ip) choices.push({label:'WireGuard · IP',origin:ip,tunnel:true})
  return choices
}

// A public QR may point to a tournament or ranking. Authentication fragments
// and private query parameters must never be copied from the address bar.
export function gamePath(url:URL) {
  const hash = /^#(turniere|spieler|ranglisten|(?:turnier|dashboard|ranglisten)\/[\w-]+)$/.test(url.hash) ? url.hash : ''
  return (url.pathname === '/index.html' ? url.pathname : '/') + hash
}
