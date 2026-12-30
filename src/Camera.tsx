import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Monitor, Radio, Search, Square, Video, VideoOff } from 'lucide-react'
import { CameraSound } from './CameraSound'
import { BrowserMicrophone } from './BrowserMicrophone'
import { BroadcastVolume } from './BroadcastVolume'
import { Select, useApp } from './ui'
import type { Tournament } from './types'
import './camera.css'

type HostState = { allowed: boolean, videoOnly?: boolean, phase: 'off' | 'preview' | 'live', error?: string, microphone?: string, audioError?: string }
type HostDevice = { id: string, name: string }
type HostAction = 'list' | 'preview' | 'publish' | 'stop' | 'microphones' | 'mic-on' | 'mic-off'

function useServerCamera(url: string, enabled: boolean) {
  const [info, setInfo] = useState<HostState | null>(null)
  const [devices, setDevices] = useState<HostDevice[]>([])
  const [inputs, setInputs] = useState<HostDevice[]>([])
  const [input, selectInput] = useState('')
  const [selected, select] = useState('')
  const [busy, setBusy] = useState<HostAction | null>(null)
  const [error, setError] = useState('')
  const operation = useRef(0)
  const privatePreview = useRef(false)
  const endpoint = url + '/host'
  const headers = { 'Content-Type': 'application/json' }

  // Only release a private preview started by this tab. Once published, FFmpeg
  // belongs to the server and keeps running even if the admin closes the page.
  useEffect(() => {
    if (!enabled) return
    function leave() {
      operation.current++
      if (privatePreview.current) {
        privatePreview.current = false
        void fetch(endpoint, { method: 'POST', headers, keepalive: true,
          body: JSON.stringify({ action: 'stop', previewOnly: true }) }).catch(() => {})
      }
      setInfo(null)
      setInputs([])
      setBusy(null)
      setError('')
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [enabled, endpoint])

  // Checking status never enumerates devices or opens a camera.
  useEffect(() => {
    if (!enabled || busy) return
    let active = true
    let timer: number
    async function check() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
        if (!response.ok) throw new Error()
        const state: HostState = await response.json()
        if (!active) return
        if (state.phase !== 'preview') privatePreview.current = false
        if (state.phase !== 'live') setInputs([])
        setInfo(state)
      } catch {
        if (!active) return
        setInfo(old => old ?? { allowed: false, phase: 'off', error: 'Der Server-PC ist zurzeit nicht erreichbar.' })
      }
      timer = window.setTimeout(check, 2000)
    }
    void check()
    return () => { active = false; clearTimeout(timer) }
  }, [enabled, endpoint, busy])

  async function run(action: HostAction) {
    if (!enabled || busy || !info?.allowed) return
    const current = ++operation.current
    if (action === 'preview') privatePreview.current = true
    setBusy(action)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers, signal: AbortSignal.timeout(16000),
        body: JSON.stringify({ action, id:action === 'preview' ? selected : action === 'mic-on' ? input : undefined }),
      })
      const result = await response.json()
      if (current !== operation.current) return
      if (!response.ok) {
        if (action === 'preview') privatePreview.current = false
        setError(result.error || 'Die Server-Kamera ist nicht verfügbar.')
      } else if (action === 'microphones') {
        const list:HostDevice[] = result.devices
        setInputs(list)
        selectInput(list[0]?.id ?? '')
        if (!list.length) setError('Kein Mikrofon gefunden. Prüfe den Anschluss und die Freigabe am Server-PC.')
      } else if (action === 'mic-on' || action === 'mic-off') {
        setInfo({...info, audioError:undefined,
          microphone:action === 'mic-on' ? inputs.find(d=>d.id===input)?.name : undefined})
      } else if (action === 'list') {
        const list: HostDevice[] = result.devices
        setDevices(list)
        select(list[0]?.id ?? '')
        if (!list.length) setError('Keine Kamera gefunden. Prüfe den USB-Anschluss und die Kamerafreigabe am Server-PC.')
      } else {
        setInputs([])
        privatePreview.current = action === 'preview'
        setInfo({ allowed: true, videoOnly:info.videoOnly, phase: action === 'publish' ? 'live' : action === 'preview' ? 'preview' : 'off' })
      }
    } catch {
      if (current === operation.current) setError('Keine Antwort von der Server-Kamera. Prüfe die Verbindung zum Server-PC.')
    } finally {
      if (current === operation.current) setBusy(null)
    }
  }

  return { info, devices, selected, select, inputs, input, selectInput, busy, error, run }
}

function ServerMicrophone({host, audible}: {host:ReturnType<typeof useServerCamera>, audible:boolean}) {
  const mic = host.info?.microphone
  const busy = !!host.busy
  return <div className={'camera-mic' + (mic ? ' transmitting' : '')}>
    <div className="mic-label">
      {mic ? <Mic size={19}/> : <MicOff size={19}/>}
      <div><strong>{mic ? audible ? 'Mikrofon live' : 'Mikrofon startet …' : 'Mikrofon am Server-PC'}</strong>
        <p>{mic ? mic + ' · Bleibt auch bei geschlossenem Browser aktiv.' : 'Alle Zuschauer können mithören, sobald du das Mikrofon einschaltest.'}</p>
      </div>
    </div>
    {mic ? <button className="btn outline" disabled={busy} onClick={()=>host.run('mic-off')}>Mikrofon ausschalten</button> : <>
      {host.inputs.length > 0 && <>
        <Select label="Server-Mikrofon" disabled={busy} value={host.input} onChange={host.selectInput}>
          {host.inputs.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
        <button className="btn primary" disabled={busy || !host.input} onClick={()=>host.run('mic-on')}>Mikrofon einschalten</button>
      </>}
      <button className={host.inputs.length ? 'icon-btn' : 'btn outline'} disabled={busy} title="Mikrofone suchen" aria-label="Mikrofone suchen"
        onClick={()=>host.run('microphones')}><Search size={16}/>{!host.inputs.length && (busy ? 'Bitte warten …' : 'Mikrofone suchen')}</button>
    </>}
    {host.info?.audioError && <p className="alert" role="alert">{host.info.audioError}</p>}
  </div>
}

function captureMessage(e: unknown) {
  const windows = /Windows/.test(navigator.userAgent)
  switch (e instanceof DOMException ? e.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Erlaube die Kamera für diese Seite über das Symbol neben der Adressleiste.' +
        (windows ? ' Aktiviere unter Windows in den Einstellungen unter Datenschutz → Kamera auch den Zugriff für Desktop-Apps.' : '')
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Keine passende Kamera gefunden. Prüfe den USB-Anschluss und suche erneut nach Kameras.'
    case 'NotReadableError':
    case 'AbortError':
      return 'Die Kamera ist blockiert. Schließe andere Kamera-Apps, Videokonferenzen oder Browser-Tabs und versuche es erneut.'
    default:
      return 'Die Kamera konnte nicht geöffnet werden. Prüfe den Anschluss und die Freigabe im Browser.'
  }
}

// Keep at most one upload in flight, even when the network is slower than the camera.
function broadcast(url: string, video: HTMLVideoElement, ready: (key:string) => void, fail: (message: string) => void) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  let key = ''
  let lastTime = -1
  let lastFrame = performance.now()
  let stopped = false
  let timer: number

  function stop() {
    stopped = true
    clearTimeout(timer)
    if (key) {
      void fetch(url, { method: 'DELETE', headers: { 'X-Camera-Key': key }, keepalive: true }).catch(() => {})
      key = ''
    }
  }
  async function send() {
    const start = performance.now()
    try {
      if (!key) {
        const lease = await fetch(url, { method: 'PUT', signal: AbortSignal.timeout(5000) })
        if (!lease.ok) {
          const { error } = await lease.json()
          if (!stopped) fail(error)
          return
        }
        key = (await lease.json()).key
        if (stopped) return stop()
      }
      // Don't keep advertising a frozen picture as live if the browser suspends capture.
      if (video.readyState < 2 || video.currentTime === lastTime) {
        if (start - lastFrame > 4000) return fail('Das Kamerabild ist stehen geblieben. Öffne die Kamera erneut.')
        if (video.paused) void video.play().catch(() => {})
        timer = window.setTimeout(send, 125)
        return
      }
      lastTime = video.currentTime
      lastFrame = start
      const ratio = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight))
      const width = Math.round(video.videoWidth * ratio)
      const height = Math.round(video.videoHeight * ratio)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      ctx.drawImage(video, 0, 0, width, height)
      const frame = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.68))
      if (stopped) return
      if (!frame) return fail('Kein Kamerabild verfügbar.')
      const response = await fetch(url, {
        method: 'POST', headers: { 'X-Camera-Key': key }, body: frame, signal: AbortSignal.timeout(5000),
      })
      if (stopped) return
      if (!response.ok) {
        const { error } = await response.json()
        if (!stopped) fail(error)
        return
      }
      ready(key)
      timer = window.setTimeout(send, Math.max(0, 125 - (performance.now() - start)))
    } catch {
      if (!stopped) fail('Die Übertragung wurde unterbrochen. Prüfe deine Verbindung.')
    }
  }
  window.addEventListener('pagehide', stop)
  void send()
  return () => {
    window.removeEventListener('pagehide', stop)
    stop()
  }
}

export function useFeed(url: string, enabled: boolean) {
  const picture = useRef<HTMLImageElement>(null)
  const [status, setStatus] = useState<'idle' | 'live' | 'unavailable'>('idle')
  const [audio,setAudio] = useState('')
  useEffect(() => {
    setAudio('')
    if (!enabled) {
      setStatus('idle')
      return
    }
    const image = picture.current!
    let active = true
    let timer: number
    let previous = ''
    let tag = ''
    function clear() {
      if (previous) URL.revokeObjectURL(previous)
      previous = tag = ''
      image.removeAttribute('src')
    }
    async function read() {
      try {
        const response = await fetch(url, {
          cache: 'no-store', signal: AbortSignal.timeout(5000), headers: tag ? { 'If-None-Match': tag } : {},
        })
        if (!active) return
        setAudio(response.headers.get('X-Camera-Audio') || '')
        if (response.status === 200) {
          const blob = await response.blob()
          if (!active) return
          if (previous) URL.revokeObjectURL(previous)
          previous = URL.createObjectURL(blob)
          image.src = previous
          // A successful HTTP response alone is not enough to publish a preview.
          await image.decode()
          if (!active) return
          tag = response.headers.get('etag') ?? ''
          setStatus('live')
        } else if (response.status !== 304) {
          clear()
          setStatus(response.status === 204 ? 'idle' : 'unavailable')
        }
      } catch {
        if (!active) return
        clear()
        setAudio('')
        setStatus('unavailable')
      }
      timer = window.setTimeout(read, previous ? 100 : 1800)
    }
    void read()
    return () => { active = false; clearTimeout(timer); clear() }
  }, [url, enabled])
  return { picture, status, audio:enabled && status==='live' ? audio : '' }
}

export function Camera({t, active = true, onMic}: {t: Tournament, active?: boolean, onMic:(active:boolean)=>void}) {
  const { session } = useApp()
  // Changing tournament or losing admin access releases the old device and feed.
  return <CameraPanel key={[t.id, t.finished, session.admin].join('/')} t={t} admin={session.admin} active={active && !t.finished} onMic={onMic}/>
}

function CameraPanel({t, admin, active, onMic}: {t: Tournament, admin: boolean, active: boolean, onMic:(active:boolean)=>void}) {
  const url = '/api/camera/' + encodeURIComponent(t.id)
  const panel = useRef<HTMLElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const media = useRef<MediaStream | null>(null)
  const request = useRef(0)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [selected, select] = useState('')
  const [choice, setSource] = useState<'browser' | 'server'>()
  const [visible, setVisible] = useState(false)
  const [phase, setPhase] = useState<'off' | 'opening' | 'preview' | 'starting' | 'live'>('off')
  const [error, setError] = useState('')
  const [publisher,setPublisher] = useState('')
  const [browserMic,setBrowserMic] = useState(false)
  const [hostMic,setHostMic] = useState(false)
  const host = useServerCamera(url, (active || hostMic) && admin && phase === 'off')
  const { picture, status, audio } = useFeed(url, active && visible && phase === 'off' && host.busy !== 'preview' && host.busy !== 'stop')
  const sending = phase === 'live' || phase === 'starting'
  const watching = status === 'live' && phase === 'off'
  const privateFeed = host.info?.phase === 'preview' && host.info.allowed
  const serverLive = host.info?.phase === 'live'
  const local = phase === 'preview' || sending
  const available = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia
  const source = choice ?? (!available && host.info?.allowed ? 'server' : 'browser')
  const canControlMic = !!host.info?.allowed && !host.info.videoOnly

  // Suspend viewing when the camera tab is hidden. A running broadcast stays on.
  useEffect(() => {
    let inView = false
    const update = () => setVisible(inView && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; update() })
    observer.observe(panel.current!)
    document.addEventListener('visibilitychange', update)
    const leave = () => stop()
    window.addEventListener('pagehide', leave)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pagehide', leave)
      release()
    }
  }, [])

  useEffect(() => {
    if (sending) return broadcast(url, video.current!, key => {setPublisher(key); setPhase('live')}, stop)
  }, [url, sending])

  useEffect(()=>setHostMic(!!host.info?.microphone),[host.info?.microphone])
  useEffect(()=>{
    onMic(browserMic || hostMic)
    return ()=>onMic(false)
  },[browserMic,hostMic,onMic])

  useEffect(() => {
    if (!active && !sending && phase !== 'off') stop()
  }, [active, phase, sending])

  function release() {
    request.current++
    media.current?.getTracks().forEach(track => track.stop())
    media.current = null
    if (video.current) video.current.srcObject = null
  }
  function stop(reason = '') {
    release()
    setPublisher('')
    setPhase('off')
    setError(reason)
  }
  async function findDevices() {
    const current = request.current
    const list = await navigator.mediaDevices.enumerateDevices().catch(() => [])
    if (request.current !== current) return
    const cameras = list.filter(device => device.kind === 'videoinput' && device.deviceId)
    setDevices(cameras)
    const input = media.current?.getVideoTracks()[0]?.getSettings().deviceId
    select(input || cameras[0]?.deviceId || '')
    if (!media.current) setError(cameras.length ? '' : 'Öffne die Kamera, um Zugriff zu erlauben. Dann kannst du weitere Kameras auswählen.')
  }
  async function preview(id = selected) {
    release()
    const current = request.current
    setPhase('opening')
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: {
          width: { ideal: 1280 }, height: { ideal: 720 },
          ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }),
        },
      })
      if (request.current !== current) return stream.getTracks().forEach(track => track.stop())
      media.current = stream
      stream.getVideoTracks()[0].onended = () => {
        if (request.current === current) stop('Die Kamera wurde getrennt.')
      }
      video.current!.srcObject = stream
      await video.current!.play()
      if (request.current !== current) return
      setPhase('preview')
      if (typeof navigator.mediaDevices.enumerateDevices === 'function') await findDevices()
    } catch (e) {
      if (request.current !== current) return
      stop(captureMessage(e))
    }
  }
  async function stopRemote() {
    try {
      const result = await fetch(url, { method: 'DELETE' })
      if (!result.ok) throw new Error()
      setError('')
    } catch {
      setError('Die Übertragung konnte nicht beendet werden.')
    }
  }

  function endLive() {
    if (sending) stop()
    else if (serverLive && host.info?.allowed) void host.run('stop')
    else void stopRemote()
  }
  const live = phase === 'live' || (watching && !privateFeed)
  const opening = phase === 'opening' || host.busy === 'preview'
  const idle = !local && !watching && !privateFeed && !serverLive && !opening
  const message = error || (source === 'server' || privateFeed || serverLive ? host.error || host.info?.error : '')
  const picker = <Select label="Kamera auswählen" value={selected} onChange={local ? preview : select}>
    {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Kamera ' + (i + 1)}</option>)}
  </Select>
  return <section className="panel camera-panel" ref={panel}>
    <div className="camera-heading">
      <h2>Tischkamera</h2>
      <span className={'camera-state' + (live ? ' on' : '')} role="status">
        {live ? 'Live' : phase === 'preview' || privateFeed ? 'Vorschau' : opening ? 'Öffnen …'
          : phase === 'starting' || serverLive ? 'Verbinden …' : 'Offline'}
      </span>
    </div>
    {idle && admin && !t.finished && <div className="segmented camera-sources" role="group" aria-label="Kameraquelle">
      <button aria-pressed={source === 'browser'} disabled={!!host.busy} onClick={() => { setSource('browser'); setError('') }}>
        <Video size={16}/>Browser
      </button>
      <button aria-pressed={source === 'server'} disabled={!!host.busy} onClick={() => { setSource('server'); setError('') }}>
        <Monitor size={16}/>Server-PC
      </button>
    </div>}
    <div className="camera-stage" hidden={!local && !watching && phase !== 'opening'}>
      <video ref={video} muted playsInline autoPlay hidden={!local && phase !== 'opening'} aria-label="Lokales Kamerabild"/>
      <img ref={picture} hidden={!watching} alt={(privateFeed ? 'Private Vorschau' : 'Livebild vom Kickertisch') + ' · ' + t.name}/>
    </div>
    {message && <div className="alert" role="alert">{message}</div>}
    {opening && <div className="camera-controls">
      <p role="status">{phase === 'opening' ? 'Erlaube den Kamerazugriff im Browser.' : 'FFmpeg öffnet die Kamera am Server-PC …'}</p>
      {phase === 'opening' && <button className="btn outline" onClick={() => stop()}>Abbrechen</button>}
    </div>}
    {idle && (!admin || t.finished) && <div className="camera-idle">
      <VideoOff size={27}/>
      <h3>{t.finished ? 'Das Turnier ist beendet' : status === 'unavailable' ? 'Verbindung unterbrochen' : 'Keine Liveübertragung'}</h3>
      <p>{t.finished ? 'Es gibt keine Aufzeichnung.' : 'Sobald die Turnierleitung überträgt, erscheint das Livebild hier.'}</p>
    </div>}
    {idle && admin && !t.finished && source === 'browser' && <div className="camera-idle">
      <h3>Kamera an diesem Gerät</h3>
      {available ? <>
        <p>Der Browser zeigt zuerst eine private Vorschau. Lass diese Turnierseite während der Übertragung geöffnet.</p>
        {devices.length > 0 && picker}
        <div className="camera-buttons">
          <button className="btn primary" onClick={() => preview()}><Video size={17}/>Kamera öffnen</button>
          {typeof navigator.mediaDevices.enumerateDevices === 'function' &&
            <button className="btn outline" onClick={findDevices}><Search size={16}/>Kameras suchen</button>}
        </div>
      </> : window.isSecureContext ? <p>Der Browser bietet keinen Kamerazugriff an. Versuche es mit einem aktuellen Browser oder wähle „Server-PC“.</p>
        : <p>Die Kamera dieses Geräts benötigt HTTPS oder localhost. Für die USB-Kamera am Raspberry Pi oder PC wähle <strong>Server-PC</strong>.</p>}
    </div>}
    {idle && admin && !t.finished && source === 'server' && <div className="camera-idle">
      <h3>Kamera am Server-PC</h3>
      {!host.info ? <p>Server wird geprüft …</p> : !host.info.allowed
        ? <p>Öffne den Link der Hauptleitung direkt im Heimnetz über die Hauptadresse oder die lokale IP des Servers. Am Server-PC kannst du auch localhost verwenden.</p>
        : <>
          <p>FFmpeg liest die Kamera am Raspberry Pi oder PC. Nach der Freigabe läuft das Bild auch bei geschlossenem Browser weiter.</p>
          {host.info.videoOnly && !window.isSecureContext && <p className="hint small">HTTP ist unverschlüsselt. Nutze nur ein vertrautes Netzwerk.</p>}
          {host.devices.length > 0 && <Select label="Server-Kamera" value={host.selected} onChange={host.select} disabled={!!host.busy}>
            {host.devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
          </Select>}
          <div className="camera-buttons">
            {host.devices.length > 0 && <button className="btn primary" disabled={!!host.busy || !host.selected}
              onClick={() => host.run('preview')}><Video size={17}/>Vorschau starten</button>}
            <button className={host.devices.length ? 'btn outline' : 'btn primary'} disabled={!!host.busy}
              onClick={() => host.run('list')}><Search size={16}/>{host.busy ? 'Suche läuft …' : 'Kameras suchen'}</button>
          </div>
        </>}
    </div>}
    {privateFeed && <div className="camera-controls">
      <p>{watching ? 'Private Vorschau für 60 Sekunden. Erst nach der Freigabe sehen alle das Livebild.' +
        (canControlMic ? ' Du kannst dann ein Mikrofon zuschalten.' : ' Das Server-Mikrofon lässt sich nur über localhost einschalten.')
        : 'Warte auf ein Kamerabild vom Server-PC …'}</p>
      <button className="btn outline" disabled={!!host.busy} onClick={() => host.run('stop')}>Schließen</button>
      <button className="btn primary" disabled={!!host.busy || !watching} onClick={() => host.run('publish')}>
        <Radio size={18}/>Live übertragen
      </button>
    </div>}
    {!privateFeed && (local || watching || serverLive) && <div className="camera-controls">
      <p>{phase === 'preview' ? 'Nur du siehst die Vorschau. Nach der Freigabe sehen alle das Livebild. Du kannst dann ein Mikrofon zuschalten.'
        : sending ? 'Lass diese Turnierseite geöffnet. Du kannst zum Spielplan wechseln.'
        : serverLive ? 'Der Server-PC überträgt auch bei geschlossenem Browser weiter.' : 'Livebild vom Kickertisch'}</p>
      {phase === 'preview' && devices.length > 1 && picker}
      {watching && audio && <CameraSound key={audio} url={url} streamId={audio} monitor={serverLive && canControlMic}/>}
      {phase === 'preview' && <>
        <button className="btn outline" onClick={() => stop()}>Schließen</button>
        <button className="btn primary" onClick={() => setPhase('starting')}><Radio size={18}/>Live übertragen</button>
      </>}
      {(sending || (admin && (watching || serverLive))) &&
        <button className="btn danger" disabled={!!host.busy} onClick={endLive}><Square size={15}/>Übertragung beenden</button>}
    </div>}
    {phase==='live' && publisher && <BrowserMicrophone key={publisher} url={url} publisher={publisher} onMic={setBrowserMic}/>}
    {serverLive && canControlMic && <ServerMicrophone host={host} audible={!!audio}/>}
    {admin && ((browserMic && phase==='live' && publisher) || (serverLive && canControlMic && host.info?.microphone)) &&
      <BroadcastVolume key={'gain-'+publisher} url={url} publisher={publisher} visible={visible && active}/>}
    {!t.finished && (local || watching || admin) && <p className="camera-note">{audio || browserMic ? 'Ton verfügbar' : 'Ohne Ton'} · Keine Aufzeichnung</p>}
  </section>
}
