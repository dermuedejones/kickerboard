import { X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { hostname, networkInterfaces } from 'node:os'
import type { DatabaseSync } from 'node:sqlite'
import type { localHttps } from './localHttps.ts'
import { httpHost, webOrigin } from './networkUrls.ts'
import { isTunnelHost } from './shareUrls.ts'

type TLS = ReturnType<typeof localHttps>
type RecordData = { hostname:string, revision:number }

export class NetworkError extends Error {
  status: number
  constructor(message:string, status = 400) {
    super(message)
    this.status = status
  }
}

// Only use an alias from our own system unit, never from a browser's Host header.
export function avahiAlias() {
  if (process.platform !== 'linux') return
  try {
    const unit = readFileSync('/etc/systemd/system/kickerboard-mdns.service','utf8')
    if (!unit.startsWith('# Managed by Kickerboard setup-avahi.sh\n')) return
    const name = unit.match(/^ExecStart=\/usr\/local\/libexec\/kickerboard-mdns [\w.-]+ ([\w-]+\.local)$/m)?.[1]
    return httpHost(name)
  } catch { return }
}

function localName() {
  try { return httpHost(hostname().split('.')[0] + '.local') } catch { return }
}

function published(alias?:string) {
  if (!alias) return
  try {
    if (readFileSync('/run/kickerboard-mdns/alias','utf8').trim() === alias) return alias
  } catch { /* Older or stopped helpers only provide a suggestion. */ }
}

function addresses() {
  try {
    return Object.values(networkInterfaces()).flatMap(items => (items ?? [])
      .filter(n => n.family === 'IPv4' && !n.internal && !isTunnelHost(n.address)).map(n => n.address))
  } catch { return [] }
}

function unique(values:(string|undefined)[]) {
  return [...new Set(values.filter((value):value is string => !!value))]
}

export function createNetworkSettings(db:DatabaseSync, tls:TLS, configured?:string) {
  db.exec('CREATE TABLE IF NOT EXISTS network_settings (id INTEGER PRIMARY KEY CHECK(id=1), hostname TEXT NOT NULL, revision INTEGER NOT NULL);' +
    "INSERT OR IGNORE INTO network_settings (id,hostname,revision) VALUES (1,'',0)")
  const read = db.prepare('SELECT hostname, revision FROM network_settings WHERE id=1')
  const save = db.prepare('UPDATE network_settings SET hostname=?, revision=revision+1 WHERE id=1 AND revision=?')
  const cert = tls ? new X509Certificate(tls.cert) : undefined
  function covered(name:string) {
    return !cert || !!(isIPv4(name) ? cert.checkIP(name) : cert.checkHost(name, {subject:'never'}))
  }
  function info(port:number) {
    const saved = read.get() as RecordData
    const protocol = tls ? 'https' : 'http'
    const origin = (name:string) => webOrigin(protocol,name,port)
    const installed = avahiAlias()
    const alias = published(installed)
    const auto = tls ? tls.lanHosts ?? [tls.host] : unique([configured,alias,...addresses()])
    // If the operator later switches to a different certificate, don't send a
    // QR code to a name outside that certificate. Keep the saved preference.
    const preferred = saved.hostname && covered(saved.hostname) ? saved.hostname : !tls ? configured || alias : undefined
    const sharing = {
      origins:unique([preferred,...auto]).map(origin),
      ...(preferred ? {preferredOrigin:origin(preferred)} : {}),
    }
    // Explicit HTTPS_HOST normally limits links to one name. The owner can also
    // choose an active alias or interface IP covered by the same certificate.
    const qrPreferred = preferred || (tls && !tls.lanHosts ? tls.host : undefined)
    const adminSharing = tls ? {
      origins:unique([qrPreferred,...auto,alias,...addresses()]).filter(covered).map(origin),
      ...(qrPreferred ? {preferredOrigin:origin(qrPreferred)} : {}),
    } : sharing
    const suggestions = unique([installed,configured,localName(),'kickerboard.local',...auto]).filter(covered)
    return {
      sharing,adminSharing,
      settings:{...saved,protocol,port,automaticOrigin:auto.length ? origin(auto[0]) : '',
        automaticPreferred: !tls && !!(configured || alias),suggestions},
      hint: !tls && !alias && !configured && !saved.hostname && existsSync('/run/avahi-daemon/socket') ? installed || localName() : undefined,
    }
  }
  function update(body:Record<string,unknown>) {
    if (typeof body?.hostname !== 'string' || typeof body.revision !== 'number' ||
        !Number.isSafeInteger(body.revision) || body.revision < 0) throw new NetworkError('Ungültige Adresseinstellungen.')
    let host
    try { host = httpHost(body.hostname) } catch (e) {
      throw new NetworkError((e as Error).message)
    }
    if (host && !covered(host)) throw new NetworkError('Das HTTPS-Zertifikat deckt diesen Namen nicht ab. Prüfe HTTPS_HOST und das Zertifikat am Server.')
    if (!save.run(host ?? '',body.revision).changes)
      throw new NetworkError('Die Hauptadresse wurde inzwischen geändert. Öffne die Einstellungen erneut.',409)
  }
  function cameraHost(host:string) {
    if (!covered(host)) return false
    // The default alias also works with a manually installed Avahi service.
    return host === 'kickerboard.local' || host === configured || host === tls?.host ||
      host === (read.get() as RecordData).hostname || host === localName() || host === published(avahiAlias())
  }
  return {info,update,cameraHost}
}
