import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Volume2, VolumeX } from 'lucide-react'
import './cameraSound.css'

// Mono 16-bit little-endian PCM. A network read may even split a sample.
// Schedule 40 ms blocks on the audio clock, independent of image polling.
function playBlocks(context:AudioContext) {
  const rate = 16000
  const block = new Uint8Array(1280)
  const pcm = new DataView(block.buffer)
  let filled = 0
  let next = 0
  return (bytes:Uint8Array) => {
    for (let offset = 0; offset < bytes.length;) {
      const count = Math.min(block.length - filled, bytes.length - offset)
      block.set(bytes.subarray(offset, offset + count), filled)
      filled += count
      offset += count
      if (filled < block.length) break
      filled = 0
      // Discard excess backlog after a stall instead of drifting behind the picture.
      const now = context.currentTime
      if (next > now + .32 || bytes.length - offset > rate * 2 * .2) continue
      const buffer = context.createBuffer(1, block.length / 2, rate)
      const samples = buffer.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = pcm.getInt16(i * 2, true) / 32768
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      source.onended = () => source.disconnect()
      if (next < now + .005) next = now + .10
      source.start(next)
      next += buffer.duration
    }
  }
}

export function CameraSound({url,streamId,dashboard = false,monitor = false}: {url:string,streamId:string,dashboard?:boolean,monitor?:boolean}) {
  const active = useRef<AbortController | null>(null)
  const [phase,setPhase] = useState<'off' | 'starting' | 'on' | 'error'>('off')
  useEffect(() => () => active.current?.abort(), [url,streamId])

  async function toggle() {
    if (active.current) {
      active.current.abort()
      active.current = null
      setPhase('off')
      return
    }
    const request = new AbortController()
    active.current = request
    setPhase('starting')
    const {signal} = request
    function fail() {
      if (signal.aborted) return
      setPhase('error')
      active.current = null
      request.abort()
    }
    let timer = window.setTimeout(fail, 6000)
    try {
      // Resume directly in the user gesture, including on iOS. Never share
      // the stadium effects context or play a newly published microphone.
      const context = new AudioContext({latencyHint:'interactive'})
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        void context.close().catch(() => {})
      }, {once:true})
      await context.resume()
      const response = await fetch(url + '/audio', {
        cache:'no-store', signal, headers:{'X-Camera-Audio':streamId},
      })
      if (response.status !== 200 || !response.body) return fail()
      const reader = response.body.getReader()
      const play = playBlocks(context)
      let first = true
      while (!signal.aborted) {
        const {done,value} = await reader.read()
        if (signal.aborted) return
        if (done || context.state !== 'running') return fail()
        clearTimeout(timer)
        timer = window.setTimeout(fail, 6000)
        play(value)
        if (first) {
          first = false
          setPhase('on')
        }
      }
    } catch {
      clearTimeout(timer)
      fail()
    }
  }

  const enabled = phase === 'on' || phase === 'starting'
  const label = monitor ? enabled ? 'Mithören beenden' : 'Hier mithören' : enabled ? 'Ton ausschalten' : 'Ton einschalten'
  return <>
    <button type="button" className={dashboard ? 'tv-camera-sound' : 'btn outline camera-sound'}
      aria-label={label} title={label} aria-pressed={enabled} onClick={toggle}>
      {phase === 'starting' ? <LoaderCircle size={17}/> : enabled ? <Volume2 size={17}/> : <VolumeX size={17}/>}
      {!dashboard && label}
    </button>
    {phase === 'error' && <span className="camera-sound-error" role="status">Ton nicht verfügbar. Erneut versuchen.</span>}
  </>
}
