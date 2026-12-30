import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { captureHostCamera, captureHostMicrophone, listHostCameras, listHostMicrophones, type HostDevice } from './hostCamera.ts'
import { audioChannel, uploadSamples, type CameraAudio } from './cameraAudio.ts'
import { directCameraRequest, directLocalRequest } from './networkAccess.ts'
import type { State } from './types.ts'

const lifetime = 6_000
const limit = 384 * 1024

type CameraSource = {
  list: typeof listHostCameras, capture: typeof captureHostCamera,
  microphones?: typeof listHostMicrophones, record?: typeof captureHostMicrophone,
}
export const localSource: CameraSource = {
  list: listHostCameras, capture: captureHostCamera,
  microphones: listHostMicrophones, record: captureHostMicrophone,
}
type Frame = { jpeg?: Buffer, tag?: string, audio?: CameraAudio, gain?: number }
type BrowserFeed = Frame & {
  kind: 'browser'
  key: string
  expires: number
  timer: NodeJS.Timeout
}
type HostFeed = Frame & {
  kind: 'host'
  device: string
  microphones?: Map<string,HostDevice>
  microphone?: HostDevice
  audioError?: string
  preview: boolean
  timer: NodeJS.Timeout
  stop?: () => void
  ready: (error?: string) => void
}
type Feed = BrowserFeed | HostFeed

// Inspect the JPEG's frame header before sending it to the browsers' decoders.
function validFrame(bytes: Buffer) {
  if (bytes.length < 16 || bytes.readUInt16BE() !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false
  for (let i = 2; i + 9 < bytes.length && bytes[i] === 0xff;) {
    const marker = bytes[i + 1]
    const length = bytes.readUInt16BE(i + 2)
    if (length < 2 || i + 2 + length > bytes.length) break
    // Baseline or progressive JPEG, with no more than 1280 pixels on either axis.
    if (marker === 0xc0 || marker === 0xc2) {
      const height = bytes.readUInt16BE(i + 5)
      const width = bytes.readUInt16BE(i + 7)
      return length >= 11 && Math.min(width, height) > 0 && Math.max(width, height) <= 1280
    }
    if (marker === 0xda) break
    i += 2 + length
  }
  return false
}

export function createCamera(source = localSource, knownHost: (host:string)=>boolean = () => false) {
  const feeds = new Map<string, Feed>()
  const errors = new Map<string, string>()
  let devices: HostDevice[] = []
  let scanning: ReturnType<typeof source.list> | undefined
  let serial = 0

  function remove(id: string, error?: string) {
    const feed = feeds.get(id)
    if (!feed) return
    feeds.delete(id)
    clearTimeout(feed.timer)
    feed.audio?.close()
    if (feed.kind === 'host') {
      if (error) errors.set(id, error)
      feed.ready(error ?? 'Vorschau beendet.')
      feed.stop?.()
    }
  }

  function openAudio(feed: Feed) {
    const channel = audioChannel(reason => {
      if (feed.audio !== channel) return
      delete feed.audio
      if (feed.kind === 'host') {
        delete feed.microphone
        feed.audioError = reason
      }
    }, feed.gain)
    feed.audio = channel
    return channel
  }

  function store(feed: Feed, jpeg: Buffer) {
    feed.jpeg = jpeg
    feed.tag = '"' + (++serial) + '"'
  }

  async function preview(id: string, device: HostDevice): Promise<string | undefined> {
    errors.delete(id)
    const { promise, resolve } = Promise.withResolvers<string | undefined>()
    function fail(message: string) {
      if (feeds.get(id) === feed) remove(id, message)
    }
    const feed: HostFeed = {
      kind: 'host', device: device.id, preview: true, ready: resolve,
      timer: setTimeout(() => fail('Kein Kamerabild empfangen. Prüfe den Anschluss.'), 12_000).unref(),
    }
    feeds.set(id, feed)
    try {
      feed.stop = source.capture(device, jpeg => {
        if (feeds.get(id) !== feed) return
        if (jpeg.length > limit || !validFrame(jpeg)) return fail('Ungültiges Kamerabild vom Server-PC.')
        if (!feed.jpeg) {
          clearTimeout(feed.timer)
          feed.timer = setTimeout(() => fail('Die Vorschau ist abgelaufen. Starte sie bei Bedarf erneut.'), 60_000).unref()
          feed.ready()
        }
        store(feed, jpeg)
      }, fail)
      if (feeds.get(id) !== feed) feed.stop()
    } catch {
      fail('Die Kamera konnte nicht geöffnet werden. Prüfe FFmpeg auf dem Server-PC.')
    }
    return promise
  }

  async function camera(path: string, req: IncomingMessage, res: ServerResponse,
    state: Pick<State, 'tournaments'>, session: { admin: boolean, playerId?:string|null }, body: Record<string,unknown> = {}) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    function finish(status: number, error?: string) {
      req.resume()
      res.statusCode = status
      res.end(error ? JSON.stringify({ error }) : undefined)
    }

    function json(result: object) {
      res.end(JSON.stringify(result))
    }
    const route = /^\/api\/camera\/([\w-]{1,100})(\/host|\/audio|\/gain)?$/.exec(path)
    if (!route) return finish(404, 'Unbekannte Kamera.')
    const id = route[1]
    const tournament = state.tournaments.find(t => t.id === id)
    if (!tournament || tournament.finished) {
      remove(id)
      return finish(404, 'Kein laufendes Turnier.')
    }
    const previous = feeds.get(id)
    if (previous?.kind === 'browser' && previous.expires <= Date.now()) remove(id)
    const feed = feeds.get(id)
    const local = session.admin && directLocalRequest(req)
    const videoAllowed = () => local || (session.admin && session.playerId === null && directCameraRequest(req, knownHost))
    if (route[2] === '/gain') {
      if (!session.admin || (feed?.kind === 'host' && !local) ||
        (feed?.kind === 'browser' && req.headers['x-camera-key'] !== feed.key))
        return finish(403, 'Nur die sendende Turnierleitung kann die Lautstärke einstellen.')
      if (!feed?.audio) return finish(409, 'Das Mikrofon ist ausgeschaltet.')
      if (req.method === 'GET') return json(feed.audio.controls())
      if (req.method !== 'POST') return finish(405, 'Methode nicht erlaubt.')
      // Discard delayed changes when the microphone was stopped or replaced.
      if (body?.id !== feed.audio.controls().id) return finish(409, 'Die Tonübertragung hat gewechselt.')
      const gain = body.gain
      if (typeof gain !== 'number' || !Number.isInteger(gain) || gain < 0 || gain > 400)
        return finish(400, 'Die Sendelautstärke muss zwischen 0 und 400 % liegen.')
      feed.gain = gain
      feed.audio.setGain(gain)
      return json(feed.audio.controls())
    }
    if (route[2] === '/audio') {
      const channel = feed?.audio
      if (req.method === 'GET') {
        const stream = req.headers['x-camera-audio']
        if (!feed?.jpeg || (feed.kind==='host' && feed.preview) || !channel?.id ||
          (stream !== undefined && stream !== channel.id)) return finish(204)
        return channel.listen(res)
      }
      if (!session.admin) return finish(403, 'Nur die Turnierleitung kann Ton übertragen.')
      if (req.method === 'DELETE' && !channel) return finish(204)
      if (feed?.kind !== 'browser' || !feed.jpeg) return finish(409, 'Starte zuerst die Browser-Übertragung.')
      const key = req.headers['x-camera-key']
      if (req.method === 'PUT') {
        if (key !== feed.key) return finish(403, 'Nur der Sender kann das Mikrofon einschalten.')
        // A fresh key prevents an upload from the previous activation crossing a mute.
        channel?.close()
        return json({key:openAudio(feed).key})
      }
      if (!channel || key !== channel.key) return finish(409, 'Die Tonübertragung wurde beendet.')
      if (req.method === 'DELETE') {
        channel.close()
        return finish(204)
      }
      if (req.method !== 'POST') return finish(405, 'Methode nicht erlaubt.')
      const status = await uploadSamples(req, channel, () =>
        feeds.get(id) === feed && feed.expires > Date.now() && feed.audio === channel)
      return finish(status, status === 204 ? undefined : 'Das Tonpaket wurde nicht angenommen.')
    }
    if (route[2] === '/host') {
      if (!session.admin) return finish(403, 'Nur für die Turnierleitung.')
      const allowed = videoAllowed()
      if (req.method === 'GET') {
        const phase = feed?.kind !== 'host' ? 'off' : !feed.preview ? 'live' : allowed ? 'preview' : 'off'
        const mic = local && feed?.kind === 'host' && !feed.preview ? {
          microphone: feed.microphone?.name, audioError: feed.audioError,
        } : {}
        return json({ allowed, phase, error: allowed ? errors.get(id) : undefined, ...mic,
          ...(allowed && !local ? {videoOnly:true} : {}) })
      }
      if (!allowed) return finish(403, 'Öffne den Link der Hauptleitung direkt im Heimnetz oder nutze localhost am Server-PC.')
      if (req.method !== 'POST') return finish(405, 'Methode nicht erlaubt.')
      if (!local && !['list','preview','publish','stop'].includes(String(body?.action)))
        return finish(403, 'Das Server-Mikrofon lässt sich nur über localhost steuern.')
      switch (body?.action) {
        case 'microphones': {
          if (feed?.kind !== 'host' || feed.preview) return finish(409, 'Starte zuerst die Liveübertragung.')
          if (!source.microphones) return finish(503, 'Keine Mikrofonquelle verfügbar.')
          try {
            const inputs = await source.microphones()
            if (feeds.get(id) !== feed) return finish(409, 'Die Übertragung wurde beendet.')
            // Opaque choices are valid only for this published video feed.
            feed.microphones = new Map(inputs.map(input => [randomUUID(),input]))
            return json({devices:Array.from(feed.microphones, ([id,input]) => ({id,name:input.name}))})
          } catch (e) {
            return finish(503, e instanceof Error ? e.message : 'Mikrofonsuche fehlgeschlagen.')
          }
        }
        case 'mic-on': {
          if (feed?.kind !== 'host' || feed.preview || !feed.jpeg) return finish(409, 'Starte zuerst die Liveübertragung.')
          const input = typeof body.id === 'string' && feed.microphones?.get(body.id)
          if (!source.record || !input) return finish(400, 'Suche erneut nach Mikrofonen und wähle ein Gerät aus.')
          if (feed.audio || [...feeds.values()].some(f => f.kind === 'host' && f.microphone?.id === input.id)) {
            return finish(409, 'Das Mikrofon wird bereits verwendet.')
          }
          feed.microphone = input
          delete feed.audioError
          const channel = openAudio(feed)
          try {
            channel.attach(source.record(input,channel.send,channel.close))
          } catch {
            channel.close('Das Mikrofon am Server-PC konnte nicht gestartet werden.')
          }
          if (!feed.audio) return finish(503, feed.audioError)
          return json({ok:true})
        }
        case 'mic-off':
          if (feed?.kind === 'host') feed.audio?.close()
          return json({ok:true})
        case 'list':
          errors.delete(id)
          try {
            // Share concurrent probes, and only accept devices we discovered ourselves.
            scanning ??= source.list().finally(() => { scanning = undefined })
            devices = await scanning
            return json({ devices: devices.map(({id,name}) => ({id,name})) })
          } catch (e) {
            devices = []
            return finish(503, e instanceof Error ? e.message : 'Kamerasuche fehlgeschlagen.')
          }
        case 'preview': {
          if (feed) return finish(409, 'Eine andere Kamera überträgt bereits.')
          const selected = devices.find(item => item.id === body.id)
          if (!selected) return finish(400, 'Suche erneut nach Kameras und wähle ein Gerät aus.')
          if ([...feeds.values()].some(f => f.kind === 'host' && f.device === selected.id)) {
            return finish(409, 'Diese Kamera wird in einem anderen Turnier verwendet.')
          }
          const error = await preview(id, selected)
          if (error) return finish(503, error)
          return json({ ok: true })
        }
        case 'publish':
          if (feed?.kind !== 'host' || !feed.preview || !feed.jpeg) return finish(409, 'Starte zuerst die Vorschau.')
          clearTimeout(feed.timer)
          feed.preview = false
          return json({ ok: true })
        case 'stop':
          if (feed?.kind === 'host' && (!body.previewOnly || feed.preview)) remove(id)
          return json({ ok: true })
        default:
          return finish(400, 'Unbekannte Kameraaktion.')
      }
    }
    if (req.method === 'GET') {
      if (!feed?.jpeg) return finish(204)
      if (feed.kind === 'host' && feed.preview) {
        // The spectator dashboard can share the local administrator's session.
        const publicOnly = new URL(req.url || '/', 'http://localhost').searchParams.has('public', '1')
        if (publicOnly || !videoAllowed()) return finish(204)
      }
      res.setHeader('ETag', feed.tag!)
      if (feed.audio?.id) res.setHeader('X-Camera-Audio',feed.audio.id)
      if (req.headers['if-none-match'] === feed.tag) return finish(304)
      res.setHeader('Content-Type', 'image/jpeg')
      return void res.end(feed.jpeg)
    }
    if (!session.admin) return finish(403, 'Nur die Turnierleitung kann die Kamera steuern.')

    // A publisher reserves a single feed. Its old POSTs cannot revive a stopped stream.
    if (req.method === 'PUT') {
      if (feed) return finish(409, 'Eine andere Kamera überträgt bereits.')
      const key = randomUUID()
      const timer = setTimeout(() => remove(id), lifetime).unref()
      errors.delete(id)
      feeds.set(id, { kind: 'browser', key, expires: Date.now() + lifetime, timer })
      return void res.end(JSON.stringify({ key }))
    }
    if (req.method === 'DELETE') {
      if (feed?.kind === 'host' && feed.preview && !videoAllowed()) return finish(204)
      const key = req.headers['x-camera-key']
      if (!key || (feed?.kind === 'browser' && key === feed.key)) remove(id)
      return finish(204)
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, PUT, POST, DELETE')
      return finish(405, 'Methode nicht erlaubt.')
    }
    if (feed?.kind !== 'browser' || feed.key !== req.headers['x-camera-key']) return finish(409, 'Die Übertragung wurde beendet.')
    if (req.headers['content-type'] !== 'image/jpeg') return finish(415, 'JPEG-Bild erwartet.')
    const chunks: Buffer[] = []
    let length = 0
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        length += chunk.length
        if (length > limit) return finish(413, 'Das Kamerabild ist zu groß.')
        chunks.push(chunk)
      }
    } catch {
      return finish(400, 'Unvollständiges Kamerabild.')
    }
    const jpeg = Buffer.concat(chunks)
    if (!validFrame(jpeg)) return finish(400, 'Ungültiges Kamerabild.')
    if (feeds.get(id) !== feed || feed.expires <= Date.now()) return finish(409, 'Die Übertragung wurde beendet.')
    store(feed, jpeg)
    feed.expires = Date.now() + lifetime
    feed.timer.refresh()
    return finish(204)
  }

  return Object.assign(camera, {
    prune(state: Pick<State, 'tournaments'>) {
      const active = new Set(state.tournaments.filter(t => !t.finished).map(t => t.id))
      for (const id of feeds.keys()) if (!active.has(id)) remove(id)
      for (const id of errors.keys()) if (!active.has(id)) errors.delete(id)
    },
    close() {
      for (const id of feeds.keys()) remove(id)
      errors.clear()
    },
  })
}
