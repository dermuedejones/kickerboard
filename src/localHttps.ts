import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { createSecureContext } from 'node:tls'
import forge from 'node-forge'

type Options = {
  args?: string[]
  env?: Record<string, string | undefined>
  dir?: string
  addresses?: string[]
}
type Config = { cert: Buffer, key: Buffer, host: string, lanHosts?: string[], rootPath?: string, fingerprint?: string }
type Pair = { cert: Buffer, key: Buffer }
const day = 86_400_000
const caName = 'Kickerboard Local CA'

function privateAddress(ip: string) {
  return isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
}

function localAddresses() {
  try {
    // Prefer Wi-Fi and Ethernet over VPNs and virtual adapters. Keep the others
    // available for hosts whose interface names do not describe the connection.
    const physical = /^(wi-fi|wlan|ethernet|eth\d|en\d|en[ops]|wl[ops])/i
    return Object.entries(networkInterfaces())
      .sort(([a],[b]) => Number(physical.test(b)) - Number(physical.test(a)))
      .flatMap(([,nets]) => (nets ?? []).flatMap(net => !net.internal ? [net.address] : []))
  } catch {
    return []
  }
}

function validateHost(input: string) {
  const host = input.trim().toLowerCase()
  if (isIPv4(host)) return host
  if (host.length > 253 || /^[.\d]+$/.test(host)
    || !host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw new Error('HTTPS_HOST muss ein DNS-Name oder eine IPv4-Adresse ohne Protokoll, Port oder Pfad sein.')
  }
  return host
}

function supplied(host: string, certPath: string, keyPath: string): Config {
  let cert: Buffer, key: Buffer, leaf: X509Certificate
  try {
    cert = readFileSync(certPath)
    key = readFileSync(keyPath)
    leaf = new X509Certificate(cert)
    createSecureContext({ cert, key })
  } catch {
    throw new Error('HTTPS_CERT und HTTPS_KEY prüfen. Beide PEM-Dateien müssen lesbar sein und zusammenpassen.')
  }
  if (leaf.validFromDate.getTime() > Date.now() || leaf.validToDate.getTime() <= Date.now()) {
    throw new Error('HTTPS_CERT ist abgelaufen oder noch nicht gültig. Bitte auch die Systemzeit prüfen.')
  }
  if (!(isIPv4(host) ? leaf.checkIP(host) : leaf.checkHost(host, { subject: 'never' }))) {
    throw new Error('HTTPS_HOST ist im Zertifikat aus HTTPS_CERT nicht enthalten.')
  }
  return { host, cert, key }
}

function newKey(bits: number) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: bits })
  return privateKey.export({ type: 'pkcs1', format: 'pem' }) as string
}

// Forge only assembles and signs certificates. Node generates the keys and
// checks the resulting files before using them or issuing a replacement.
function issue(pem: string, issuer?: { key: Buffer, root: X509Certificate, names: string[] }): Buffer {
  const signer = issuer?.key.toString('ascii') ?? pem
  const cert = forge.pki.createCertificate()
  cert.serialNumber = '01' + randomBytes(16).toString('hex')
  cert.publicKey = forge.pki.publicKeyFromPem(createPublicKey(pem).export({ type: 'spki', format: 'pem' }) as string)
  const now = Date.now()
  cert.validity.notBefore = new Date(now - 5 * 60_000)
  cert.validity.notAfter = new Date(issuer
    ? Math.min(now + 364 * day, issuer.root.validToDate.getTime())
    : now + 3650 * day)
  const name = issuer?.names[0] ?? caName
  cert.setSubject([{ name: 'commonName', value: name.length <= 64 ? name : 'Kickerboard' }])
  cert.setIssuer([{ name: 'commonName', value: caName }])
  cert.setExtensions([
    { name: 'subjectKeyIdentifier' },
    ...(issuer ? [
      { name: 'basicConstraints', critical: true, cA: false },
      { name: 'keyUsage', critical: true, digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: issuer.names.map(value =>
        isIPv4(value) ? { type: 7, ip: value } : { type: 2, value }) },
      // RFC 5280 key identifier matching the root's subjectKeyIdentifier.
      { name: 'authorityKeyIdentifier', keyIdentifier: createHash('sha1')
        .update(issuer.root.publicKey.export({ type: 'pkcs1', format: 'der' })).digest('latin1') },
    ] : [
      { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
      { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true },
    ]),
  ])
  cert.sign(forge.pki.privateKeyFromPem(signer), forge.md.sha256.create())
  return Buffer.from(forge.pki.certificateToPem(cert))
}

function inspect({ cert, key }: Pair, label: string, issuer?: X509Certificate) {
  try {
    const x = new X509Certificate(cert)
    const parent = issuer ?? x
    // The local root is distributed as a public file. Reject appended content
    // such as a private key even if the first PEM block is a valid certificate.
    const single = cert.toString().replaceAll('\r\n', '\n').trim() === x.toString().trim()
    const expectedRole = issuer ? !x.ca : x.ca && x.subject === 'CN=' + caName
    if (single && expectedRole && x.publicKey.asymmetricKeyType === 'rsa'
      && x.checkIssued(parent) && x.verify(parent.publicKey) && x.checkPrivateKey(createPrivateKey(key))) return x
  } catch { /* Do not report PEM contents or OpenSSL internals. */ }
  throw new Error(`${label} oder Schlüssel ungültig. Bitte das zusammengehörige Dateipaar aus der Sicherung wiederherstellen.`)
}

function generated(dir: string, selected: string | undefined, addresses: string[]): Config {
  const lan = [...new Set(addresses.filter(privateAddress))]
  const host = selected ?? lan[0] ?? 'localhost'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!lstatSync(dir).isDirectory()) throw new Error('Das HTTPS-Verzeichnis darf kein symbolischer Link sein.')
  const rootPath = join(dir, 'Kickerboard-CA.crt')
  const caKey = join(dir, 'Kickerboard-CA.key')
  const certPath = join(dir, 'Kickerboard.crt')
  const keyPath = join(dir, 'Kickerboard.key')
  function file(path: string) {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) return false
    if (!info.isFile() || info.nlink !== 1) throw new Error(`HTTPS benötigt eine normale Datei ohne Verknüpfungen: ${path}`)
    if (path.endsWith('.key') && process.platform !== 'win32' && (info.mode & 0o077)) {
      throw new Error(`Nur der Besitzer darf den privaten Schlüssel lesen. Bitte chmod 600 für ${path} setzen.`)
    }
    return true
  }
  const rootExists = file(rootPath), certExists = file(certPath)
  if (rootExists !== file(caKey) || (certExists && !rootExists)) {
    throw new Error('Lokale HTTPS-CA unvollständig. Bitte Kickerboard-CA.crt und Kickerboard-CA.key aus der Sicherung wiederherstellen.')
  }
  if (certExists !== file(keyPath)) {
    throw new Error('HTTPS-Dateipaar unvollständig. Bitte Kickerboard.crt und Kickerboard.key prüfen.')
  }
  const exclusive = { flag: 'wx', mode: 0o600 }
  if (!rootExists) {
    const key = newKey(3072)
    const cert = issue(key)
    writeFileSync(caKey, key, exclusive)
    writeFileSync(rootPath, cert, exclusive)
  }
  const signer = readFileSync(caKey)
  const root = inspect({ cert: readFileSync(rootPath), key: signer }, 'Lokale HTTPS-CA')
  const now = Date.now()
  if (root.validFromDate.getTime() > now || root.validToDate.getTime() <= now) {
    throw new Error('Lokale HTTPS-CA abgelaufen oder noch nicht gültig. Bitte Systemzeit und CA prüfen.')
  }
  const key = certExists ? readFileSync(keyPath) : Buffer.from(newKey(2048))
  let cert: Buffer | undefined = certExists ? readFileSync(certPath) : undefined
  const old = cert && inspect({ cert, key }, 'HTTPS-Serverzertifikat', root)
  // Keep the former automatic FRITZ!Box name valid on upgraded installations.
  // Fresh LAN certificates need no DNS name beyond localhost.
  const legacy = hostname().split('.')[0].toLowerCase() + '.fritz.box'
  const primary = selected ?? (old?.checkHost(legacy, { subject: 'never' }) ? legacy : 'localhost')
  const names = [...new Set([primary, 'localhost', '127.0.0.1', ...lan.toSorted()])]
  const san = names.map(name => isIPv4(name) ? 'IP Address:' + name : 'DNS:' + name).join(', ')
  if (!cert || !old || old.subjectAltName !== san || old.validFromDate.getTime() > now
    || old.validToDate.getTime() < Math.min(now + 30 * day, root.validToDate.getTime())) {
    cert = issue(key.toString('ascii'), { key: signer, root, names })
    inspect({ cert, key }, 'HTTPS-Serverzertifikat', root)
    if (certExists) {
      // Renew only our verified leaf. Never replace a private key or the CA.
      const tmp = certPath + '.' + randomBytes(8).toString('hex') + '.tmp'
      writeFileSync(tmp, cert, exclusive)
      renameSync(tmp, certPath)
    } else {
      writeFileSync(keyPath, key, exclusive)
      writeFileSync(certPath, cert, exclusive)
    }
  }
  return { host, cert, key, rootPath, fingerprint: root.fingerprint256, lanHosts: selected ? undefined : lan }
}

export function localHttps({ args = process.argv.slice(2), env = process.env, dir = 'data/https', addresses }: Options = {}): Config | undefined {
  const option = args.find(arg => arg.startsWith('--https='))
  const selected = option ? option.slice('--https='.length) : env.HTTPS_HOST
  if (env.HTTPS && !['0', '1'].includes(env.HTTPS)) throw new Error('Bitte HTTPS=1 oder HTTPS=0 angeben.')
  const external = env.HTTPS_CERT !== undefined || env.HTTPS_KEY !== undefined
  if (external && (!env.HTTPS_CERT?.trim() || !env.HTTPS_KEY?.trim() || !selected?.trim())) {
    throw new Error('Für ein eigenes Zertifikat HTTPS_CERT, HTTPS_KEY und HTTPS_HOST zusammen angeben.')
  }
  if (!args.includes('--https') && env.HTTPS !== '1' && selected === undefined) return
  const host = selected === undefined ? undefined : validateHost(selected)
  if (external) return supplied(host!, env.HTTPS_CERT!, env.HTTPS_KEY!)
  return generated(dir, host, addresses ?? localAddresses())
}
