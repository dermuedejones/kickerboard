import workletUrl from './microphone-worklet.js?url&no-inline'

function microphoneError(e: unknown) {
  switch (e instanceof DOMException ? e.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Erlaube den Mikrofonzugriff für diese Seite im Browser und in den Geräteeinstellungen.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Kein passendes Mikrofon gefunden. Prüfe den Anschluss oder wähle ein anderes Gerät.'
    case 'NotReadableError':
      return 'Das Mikrofon ist belegt. Schließe andere Audio-Apps und versuche es erneut.'
    default:
      return 'Das Mikrofon konnte nicht gestartet werden. Prüfe den Anschluss und die Freigabe im Browser.'
  }
}

// Keep microphone capture independent from video. A denied or disconnected
// microphone should neither restart nor stop the ongoing camera broadcast.
export async function startMicrophone(url: string, key: string | Promise<string>, deviceId: string,
  fail: (reason: string) => void, signal: AbortSignal): Promise<() => void> {
  const controller = new AbortController()
  let context: AudioContext | undefined
  let stream: MediaStream | undefined
  let node: AudioWorkletNode | undefined
  let stall: number | undefined
  let pending: ArrayBuffer | undefined
  let sending = false

  function stop() {
    if (controller.signal.aborted) return
    signal.removeEventListener('abort', stop)
    controller.abort()
    clearTimeout(stall)
    pending = undefined
    stream?.getTracks().forEach(track => track.stop())
    node?.port.close()
    node?.disconnect()
    void context?.close().catch(() => {})
  }
  function lost(reason: string) {
    if (controller.signal.aborted) return
    stop()
    fail(reason)
  }
  function watch() {
    clearTimeout(stall)
    stall = window.setTimeout(() => lost('Kein Mikrofonsignal. Bitte starte das Mikrofon erneut.'), 4000)
  }
  async function upload(token: string) {
    if (sending) return
    sending = true
    try {
      // One in flight, plus at most the newest packet on a slow network.
      while (pending) {
        const body = pending
        pending = undefined
        const timeout = window.setTimeout(() => lost('Die Mikrofonübertragung wurde unterbrochen.'), 3000)
        try {
          const response = await fetch(url + '/audio', {
            method: 'POST', body, signal: controller.signal,
            headers: { 'Content-Type': 'application/octet-stream', 'X-Camera-Key': token },
          })
          if (!response.ok) return lost('Die Mikrofonübertragung wurde beendet.')
        } finally {
          clearTimeout(timeout)
        }
      }
    } catch {
      lost('Die Mikrofonübertragung wurde unterbrochen. Prüfe die Verbindung.')
    } finally {
      sending = false
    }
  }

  // Open the audio context in the operator's click event, even when the
  // browser permission prompt and stream reservation are still pending.
  const reservation = Promise.resolve(key)
  void reservation.catch(() => {})
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, {once:true})
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode) {
      throw new Error('Das Browser-Mikrofon benötigt HTTPS oder localhost und einen aktuellen Browser.')
    }
    const ctx = context = new AudioContext()
    if (!ctx.audioWorklet) throw new Error('Das Browser-Mikrofon benötigt HTTPS oder localhost und einen aktuellen Browser.')
    // getUserMedia cannot be cancelled. Release any late permission grant
    // immediately, even after the tab has moved to another tournament.
    const opening = navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { channelCount: {ideal:1}, echoCancellation:true, noiseSuppression:true,
        ...(deviceId ? { deviceId: {exact:deviceId} } : {}) },
    }).then(input => {
      if (controller.signal.aborted) input.getTracks().forEach(track => track.stop())
      else stream = input
      return input
    })
    const cancelled = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once:true})
      // Stop before the server's 45-second reservation expires, even when
      // a permission prompt was ignored or the audio context cannot resume.
      stall = window.setTimeout(() => reject(new Error('Die Mikrofonfreigabe ist abgelaufen. Bitte versuche es erneut.')), 40000)
    })
    const [token, input] = await Promise.race([
      Promise.all([reservation, opening, ctx.resume(), ctx.audioWorklet.addModule(workletUrl)]),
      cancelled,
    ])
    signal.throwIfAborted()
    const track = input.getAudioTracks()[0]
    if (!track || track.readyState !== 'live') throw new Error('Das Mikrofon wurde getrennt.')
    track.onended = () => lost('Das Mikrofon wurde getrennt.')
    const source = ctx.createMediaStreamSource(input)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 6800
    const encoder = node = new AudioWorkletNode(ctx, 'kickerboard-microphone', {
      channelCount: 1, channelCountMode:'explicit',
    })
    encoder.onprocessorerror = () => lost('Das Mikrofon konnte nicht verarbeitet werden.')
    encoder.port.onmessage = ({ data }: MessageEvent<{pcm:ArrayBuffer,time:number}>) => {
      if (controller.signal.aborted) return
      encoder.port.postMessage(true)
      if (ctx.currentTime - data.time > 0.4) return
      watch()
      pending = data.pcm
      void upload(token)
    }
    // The encoder writes silence to its output, even on browsers that
    // require a connection to the destination to keep processing audio.
    source.connect(filter).connect(encoder).connect(ctx.destination)
    watch()
    return stop
  } catch (e) {
    stop()
    signal.throwIfAborted()
    if (e instanceof Error && !(e instanceof DOMException)) throw e
    throw new Error(microphoneError(e))
  }
}
