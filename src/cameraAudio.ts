import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

// The only wire format is mono signed 16-bit little-endian PCM at 16 kHz.
// A listener receives future samples only, with no replay buffer or recording.
export function audioChannel(onClose: (reason?: string) => void, initialGain = 100) {
  const clients = new Set<ServerResponse>()
  const id = randomUUID()
  let gain = initialGain
  let volume = gain / 100
  let ramp = 0
  let peak = 0
  let measured = 0
  let limitedUntil = 0

  function setGain(value:number) {
    if (gain === value) return
    gain = value
    // Silence immediately. Ease other changes over 10 ms at 16 kHz, even
    // if a packet boundary falls in the middle of the transition.
    if (!gain) volume = 0
    ramp = gain ? 160 : 0
    peak = 0
    limitedUntil = 0
  }

  function controls() {
    const now = performance.now()
    return {id,gain,peak:now - measured < 700 ? Math.round(peak * 100 / 32768) : 0,limited:now < limitedUntil}
  }

  // Process once for every listener. Capture devices can reuse the same
  // buffer, so never overwrite the incoming samples. Unity stays bit-exact.
  function adjust(input:Buffer) {
    if (!gain) return Buffer.alloc(input.length)
    const output = gain === 100 && !ramp ? input : Buffer.allocUnsafe(input.length)
    let highest = 0
    let limited = false
    for (let i=0; i<input.length; i+=2) {
      if (ramp) volume += (gain / 100 - volume) / ramp--
      const sample = input.readInt16LE(i)
      let value = sample * volume
      // Round off only boosted peaks in the top 10% of the range. Leave
      // quieter material linear and never wrap a sample through the sign bit.
      if (volume > 1 && Math.abs(value) > 29500) {
        const magnitude = Math.abs(value)
        const room = 32767 - 29500
        value = Math.sign(value) * (29500 + room * Math.tanh((magnitude - 29500) / room))
        limited = true
      }
      const pcm = Math.round(value)
      if (output !== input) output.writeInt16LE(pcm,i)
      highest = Math.max(highest, Math.abs(pcm))
    }
    const now = performance.now()
    peak = Math.max(highest, peak * Math.exp((measured - now) / 400))
    measured = now
    if (limited) limitedUntil = now + 1200
    return output
  }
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
    const output = adjust(packet)
    for (const client of clients) {
      // Never accumulate a growing queue for a slow or disconnected listener.
      if (client.destroyed || client.writableEnded || client.writableLength > 16_000) {
        clients.delete(client)
        client.destroy()
      } else client.write(output)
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
    send, listen, close, controls, setGain,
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
