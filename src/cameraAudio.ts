import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

// The only wire format is mono signed 16-bit little-endian PCM at 16 kHz.
// A listener receives future samples only, with no replay buffer or recording.
export function audioChannel(onClose: (reason?: string) => void) {
  const clients = new Set<ServerResponse>()
  const id = randomUUID()
  let active = true
  let live = false
  let stopDevice: (() => void) | undefined
  let timer = setTimeout(() => close('Das Mikrofon hat keinen Ton geliefert.'), 45_000).unref()

  function close(reason?: string) {
    if (!active) return
    active = false
    clearTimeout(timer)
    for (const client of clients) client.end()
    clients.clear()
    onClose(reason)
    stopDevice?.()
  }

  function send(packet: Buffer) {
    if (!active || !packet.length || packet.length % 2) return
    if (!live) {
      live = true
      clearTimeout(timer)
      timer = setTimeout(() => close('Die Tonübertragung wurde unterbrochen.'), 4000).unref()
    } else timer.refresh()
    for (const client of clients) {
      // Never accumulate a growing queue for a slow or disconnected listener.
      if (client.destroyed || client.writableEnded || client.writableLength > 16_000) {
        clients.delete(client)
        client.destroy()
      } else client.write(packet)
    }
  }

  function listen(res: ServerResponse) {
    res.setHeader('Content-Type','application/octet-stream')
    res.setHeader('X-Accel-Buffering','no')
    res.setHeader('X-Camera-Audio', id)
    res.flushHeaders()
    clients.add(res)
    res.once('close', () => clients.delete(res))
  }

  return {
    key:randomUUID(), // Separate from the public stream ID and from the camera key.
    get id() { return active && live ? id : '' },
    send, listen, close,
    attach(stop: () => void) {
      if (active) stopDevice = stop
      else stop()
    },
  }
}

export type CameraAudio = ReturnType<typeof audioChannel>

// Limit browser uploads to 250 ms, reject partial samples, and check the
// lease again at the end of the request in case the publisher just muted.
export async function uploadSamples(req: IncomingMessage, channel: CameraAudio, current: () => boolean) {
  if (req.headers['content-type'] !== 'application/octet-stream') return 415
  const parts: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size += chunk.length
      if (size > 8_000) return 413
      parts.push(chunk)
    }
  } catch { return 400 }
  if (!size || size % 2) return 400
  if (!current()) return 409
  channel.send(Buffer.concat(parts,size))
  return 204
}
