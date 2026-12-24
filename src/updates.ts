import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const current: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const repository = 'dermuedejones/kickerboard'
const latestUrl = 'https://api.github.com/repos/' + repository + '/releases/latest'
const downloadHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com'])
const zipName = 'Kickerboard.zip'
const maxArchive = 64 * 1024 * 1024
const stable = /^(?:0|[1-9]\d{0,14})(?:\.(?:0|[1-9]\d{0,14})){2}$/

export class UpdateError extends Error {
  status: number
  constructor(message: string, status = 502) {
    super(message)
    this.status = status
  }
}

export function isNewer(latest: string) {
  if (!stable.test(latest)) return false
  const installed = current.split('.').map(Number)
  const parts = latest.split('.').map(Number)
  const i = parts.findIndex((value, i) => value !== installed[i])
  return i !== -1 && parts[i] > installed[i]
}

// Only unsigned public requests. API redirects are rejected, and an asset
// may redirect only to GitHub's HTTPS release storage.
async function github(request: typeof fetch, url: string, limit: number, signal: AbortSignal) {
  const metadata = url === latestUrl
  for (let hop = 0; ; hop++) {
    const response = await request(url, {
      signal, redirect: 'manual', credentials: 'omit',
      headers: { 'User-Agent': 'Kickerboard/' + current, Accept: metadata ? 'application/vnd.github+json' : 'application/octet-stream' },
    })
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel()
      if (metadata && response.status === 404) throw new UpdateError('Es gibt noch keine veröffentlichte Version.', 404)
      if (response.status === 429 || response.status === 403) {
        throw new UpdateError('GitHub erlaubt gerade keine weiteren Anfragen. Bitte versuche es später erneut.', 429)
      }
      if (!metadata && hop < 3 && [301,302,303,307,308].includes(response.status)) {
        const target = URL.parse(response.headers.get('location') ?? '')
        if (target?.protocol === 'https:' && downloadHosts.has(target.hostname)
            && !target.port && !target.username && !target.password) {
          url = target.href
          continue
        }
      }
      throw new UpdateError('GitHub konnte die Veröffentlichung nicht bereitstellen.')
    }

    // Count decoded bytes even for compressed or chunked transfers.
    const tooLarge = new UpdateError('Die Update-Datei von GitHub ist zu groß.')
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body.cancel()
      throw tooLarge
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks, length)
      length += value.byteLength
      if (length > limit) {
        await reader.cancel()
        throw tooLarge
      }
      chunks.push(value)
    }
  }
}

type Asset = { name: string, state: string, size: number, browser_download_url: string, digest?: string | null }

function asset(assets: Asset[], tag: string, name: string, limit: number) {
  const matches = assets.filter(item => item?.name === name)
  const file = matches[0]
  const url = 'https://github.com/' + repository + '/releases/download/' + tag + '/' + name
  if (matches.length !== 1 || file.state !== 'uploaded' || file.browser_download_url !== url
      || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > limit) {
    throw new UpdateError('Die Datei ' + name + ' fehlt in der GitHub-Veröffentlichung oder ist ungültig.')
  }
  if (file.digest != null && (typeof file.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(file.digest))) {
    throw new UpdateError('GitHub meldet eine ungültige SHA-256-Prüfsumme.')
  }
  return { url, size: file.size, digest: file.digest?.slice(7).toLowerCase() }
}

function verify(data: Buffer, size: number, digest?: string) {
  if (data.length !== size || (digest && createHash('sha256').update(data).digest('hex') !== digest)) {
    throw new UpdateError('Die Dateigröße oder SHA-256-Prüfsumme stimmt nicht. Der Download wurde verworfen.')
  }
}

// A download always checks the latest release again, even after a successful check.
export async function getUpdate(version?: string, request: typeof fetch = fetch) {
  if (version !== undefined && !stable.test(version)) throw new UpdateError('Ungültige Versionsnummer.', 400)
  if (!stable.test(current)) throw new UpdateError('Die installierte Versionsnummer ist ungültig.', 500)
  const signal = AbortSignal.timeout(version ? 120_000 : 15_000)
  try {
    const metadata = await github(request, latestUrl, 2 * 1024 * 1024, signal)
    const release = JSON.parse(metadata.toString('utf8'))
    const tag = release?.tag_name
    if (typeof tag !== 'string' || !tag.startsWith('v') || !stable.test(tag.slice(1))
        || release.draft !== false || release.prerelease !== false || !Array.isArray(release.assets)) {
      throw new UpdateError('GitHub meldet keine gültige stabile Kickerboard-Version.')
    }
    const latest: string = tag.slice(1)
    const available = isNewer(latest)
    if (version && (version !== latest || (!available && latest !== current))) {
      throw new UpdateError('Die angeforderte Version ist nicht aktuell. Bitte prüfe erneut auf Updates.', 409)
    }
    const archive = asset(release.assets, tag, zipName, maxArchive)
    let digest = archive.digest
    if (!digest) {
      const checksum = asset(release.assets, tag, zipName + '.sha256', 1024)
      const text = await github(request, checksum.url, checksum.size, signal)
      verify(text, checksum.size, checksum.digest)
      digest = /^([a-f0-9]{64})[ \t]+\*?Kickerboard\.zip$/i.exec(text.toString('utf8').trim())?.[1].toLowerCase()
      if (!digest) throw new UpdateError('Die Datei Kickerboard.zip.sha256 enthält keine gültige Prüfsumme.')
    }
    if (!version) return { current, latest, available }
    const data = await github(request, archive.url, archive.size, signal)
    verify(data, archive.size, digest)
    if (data.length < 4 || data.readUInt32LE(0) !== 0x04034b50) throw new UpdateError('Das Update ist keine ZIP-Datei.')
    return data
  } catch (error) {
    if (error instanceof UpdateError) {
      if (error.status === 404 && !version) return { current, latest: null, available: false }
      throw error
    }
    if (signal.aborted || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))) {
      throw new UpdateError('GitHub hat nicht rechtzeitig geantwortet. Bitte versuche es erneut.', 504)
    }
    if (error instanceof SyntaxError) throw new UpdateError('GitHub hat ungültige Versionsdaten geliefert.')
    throw new UpdateError('Der Server erreicht GitHub nicht. Prüfe die Internetverbindung auf dem Server-PC.')
  }
}
