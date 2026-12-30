import type { IncomingMessage } from 'node:http'
import { isIPv4 } from 'node:net'
import { TLSSocket } from 'node:tls'

export function privateAddress(ip: string) {
  return isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
}

function forwarded(req: IncomingMessage) {
  return Object.keys(req.headers).some(key => /^(forwarded$|x-forwarded-|x-real-ip$|via$)/i.test(key))
}

// Health checks and microphone control remain restricted to loopback.
export function directLocalRequest(req: IncomingMessage) {
  return ['::1', '::ffff:127.0.0.1', '127.0.0.1'].includes(req.socket.remoteAddress ?? '')
    && /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '')
    && !forwarded(req)
}

function ipv4(address?: string) {
  return address?.replace(/^::ffff:/i, '') ?? ''
}

// Only the server authenticates the main admin. Never infer identity or a
// client's address from DNS, Origin, Host or proxy headers.
export function directCameraRequest(req: IncomingMessage, knownHost: (host:string)=>boolean) {
  const peer = ipv4(req.socket.remoteAddress)
  const local = ipv4(req.socket.localAddress)
  const loopback = peer === '127.0.0.1' && local === peer
  if (forwarded(req) || (!loopback && !(privateAddress(peer) && privateAddress(local)))) return false
  const host = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/.exec(req.headers.host?.toLowerCase() ?? '')
  if (!host) return false
  const secure = req.socket instanceof TLSSocket
  const port = Number(host[2] ?? (secure ? 443 : 80))
  if (port !== req.socket.localPort) return false
  const name = host[1]
  if (name === 'localhost' || name.endsWith('.localhost')) return false
  if (isIPv4(name) ? name !== local || !privateAddress(local) : !knownHost(name)) return false
  if (req.headers.origin) {
    const expected = new URL((secure ? 'https://' : 'http://') + name + ':' + port)
    if (req.headers.origin !== expected.origin) return false
  }
  return true
}
