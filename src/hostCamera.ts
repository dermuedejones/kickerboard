import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'

export type HostDevice = { id: string, name: string }
type Medium = 'video' | 'audio'

const missing = 'FFmpeg wurde nicht gefunden. Installiere FFmpeg auf dem Server-PC oder setze FFMPEG_PATH auf die ausführbare Datei.'
const unsupported = {
  video: 'Diese FFmpeg-Version unterstützt den Kamerazugriff auf diesem System nicht.',
  audio: 'Diese FFmpeg-Version unterstützt den Mikrofonzugriff auf diesem System nicht.',
}
const unavailable = {
  video: 'Die Kamera ist nicht verfügbar. Prüfe den Anschluss, die Kameraberechtigung und ob andere Apps die Kamera nutzen.',
  audio: 'Das Mikrofon ist nicht verfügbar. Prüfe den Anschluss, die Mikrofonberechtigung und das Aufnahmegerät am Server-PC.',
}
const maxFrame = 1024 * 1024
const startMarker = Buffer.from([0xff, 0xd8])
const endMarker = Buffer.from([0xff, 0xd9])
// DirectShow treats ':' as an input separator. Keep alternative device paths private.
const aliases = new WeakMap<HostDevice, string>()
const microphoneInputs = new WeakMap<HostDevice, string[]>()

function message(stderr: string, medium: Medium, error?: NodeJS.ErrnoException) {
  if (error?.code === 'ENOENT') return missing
  if (error?.code === 'EACCES') return 'FFmpeg hat keine Ausführungsberechtigung. Prüfe FFMPEG_PATH und die Dateirechte.'
  if (/unknown input format|no such input format|unrecognized option/i.test(stderr)) return unsupported[medium]
  if (/permission denied|access denied|not authorized|operation not permitted/i.test(stderr)) {
    if (medium === 'audio') return 'Erlaube FFmpeg den Mikrofonzugriff auf dem Server-PC.'
    return 'Der Kamerazugriff wurde verweigert. Erlaube FFmpeg den Kamerazugriff auf dem Server-PC.'
  }
  if (/busy|already in use/i.test(stderr)) return medium === 'audio'
    ? 'Das Mikrofon ist belegt. Schließe andere Aufnahme-Apps und versuche es erneut.'
    : 'Die Kamera ist belegt. Schließe andere Kamera-Apps und versuche es erneut.'
  return unavailable[medium]
}

function run(args: string[]) {
  const child = childProcess.spawn(process.env.FFMPEG_PATH?.trim() || 'ffmpeg',
    ['-hide_banner', '-nostdin', ...args], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
  const kill = () => { if (!child.killed) child.kill('SIGKILL') }
  // Signal handlers are temporary. Restore the default termination behavior
  // when the application hasn't installed its own shutdown handler.
  function interrupt(signal: 'SIGTERM' | 'SIGINT') {
    kill()
    if (!process.listenerCount(signal)) process.kill(process.pid, signal)
  }
  process.once('exit', kill)
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  child.once('close', () => {
    process.off('exit', kill)
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  })
  return child
}

function probe(args: string[], medium: Medium = 'video'): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = run(args)
    let output = ''
    const timeout = setTimeout(() => {
      reject(new Error(medium === 'audio' ? 'Die Mikrofonsuche dauert zu lange. Prüfe FFmpeg und die angeschlossenen Mikrofone.'
        : 'Die Kamerasuche dauert zu lange. Prüfe FFmpeg und die angeschlossenen Kameras.'))
      child.kill('SIGKILL')
    }, 8_000)
    function collect(text: string) {
      if (output.length < 256 * 1024) output += text
    }
    child.stderr.setEncoding('utf8').on('data', collect)
    child.stdout.setEncoding('utf8').on('data', collect)
    child.once('error', error => reject(new Error(message(output, medium, error))))
    // Both DirectShow and AVFoundation intentionally exit with an error after
    // printing the requested device list to stderr.
    child.once('close', () => {
      clearTimeout(timeout)
      const problem = message(output, medium)
      if (problem !== unavailable[medium]) reject(new Error(problem))
      else resolve(output)
    })
  })
}

function directShow(output: string, medium: Medium = 'video'): HostDevice[] {
  const devices: HostDevice[] = []
  let section: Medium | undefined
  let previous: HostDevice | undefined
  for (const line of output.split(/\r?\n/)) {
    if (/DirectShow video devices/i.test(line)) section = 'video'
    if (/DirectShow audio devices/i.test(line)) section = 'audio'
    const alias = /Alternative name "([^:]+)"\s*$/.exec(line)
    if (previous?.name.includes(':') && alias) aliases.set(previous, alias[1])
    previous = undefined
    const entry = /\]\s*"(.+)"\s*(?:\(([^)]+)\))?\s*$/.exec(line)
    if (!entry || !(entry[2] ? entry[2].toLowerCase().split(/\W+/).includes(medium) : section === medium)) continue
    const name = entry[1]
    // FFmpeg uses this zero-based occurrence number for identically named devices.
    const index = devices.filter(d => d.name === name).length
    previous = { id: `dshow:${devices.length}:${index}`, name }
    devices.push(previous)
  }
  return devices
}

function avFoundation(output: string, medium: Medium = 'video'): HostDevice[] {
  const devices: HostDevice[] = []
  let section: Medium | undefined
  for (const line of output.split(/\r?\n/)) {
    if (/AVFoundation video devices:/i.test(line)) section = 'video'
    if (/AVFoundation audio devices:/i.test(line)) section = 'audio'
    const entry = /\[(\d+)\]\s+(.+)$/.exec(line)
    if (section === medium && entry && !/^Capture (screen|window)\b/i.test(entry[2])) {
      devices.push({ id: 'avfoundation:' + entry[1], name: entry[2] })
    }
  }
  return devices
}

export async function listHostCameras(): Promise<HostDevice[]> {
  switch (os.platform()) {
    case 'win32':
      return directShow(await probe(['-f', 'dshow', '-list_devices', 'true', '-i', 'dummy']))
    case 'darwin':
      return avFoundation(await probe(['-f', 'avfoundation', '-list_devices', 'true', '-i', '']))
    case 'linux': {
      if (!/\b(video4linux2|v4l2)\b/.test(await probe(['-devices']))) throw new Error(unsupported.video)
      const names = await fs.readdir('/dev').catch(() => {
        throw new Error('Das Geräteverzeichnis /dev auf dem Server-PC ist nicht lesbar.')
      })
      return Promise.all(names.filter(name => /^video\d+$/.test(name)).map(async node => {
        const label = await fs.readFile('/sys/class/video4linux/' + node + '/name', 'utf8').catch(() => '')
        return { id: 'v4l2:' + node.slice(5), name: label.trim() ? `${label.trim()} (${node})` : node }
      }))
    }
    default: throw new Error(unsupported.video)
  }
}

function input(device: HostDevice, medium: Medium): string[] | null {
  const direct = /^dshow:\d+:(\d+)$/.exec(device.id)
  if (direct && os.platform() === 'win32') {
    const args = ['-f', 'dshow']
    if (medium === 'audio') args.push('-audio_buffer_size', '80')
    const alias = aliases.get(device)
    if (alias) return [...args, '-i', medium + '=' + alias]
    if (device.name.includes(':')) return null
    return [...args, '-' + medium + '_device_number', direct[1], '-i', medium + '=' + device.name]
  }
  const mac = /^avfoundation:(\d+)$/.exec(device.id)
  if (mac && os.platform() === 'darwin') return medium === 'audio'
    ? ['-f', 'avfoundation', '-i', 'none:' + mac[1]]
    : ['-f', 'avfoundation', '-framerate', '30', '-i', mac[1] + ':none']
  const linux = /^v4l2:(\d+)$/.exec(device.id)
  if (medium === 'video' && linux && os.platform() === 'linux') return ['-f', 'v4l2', '-i', '/dev/video' + linux[1]]
  return null
}

// Discover inputs without starting capture. Keep each argument list private
// and tied to the enumerated object.
export async function listHostMicrophones(): Promise<HostDevice[]> {
  const devices: HostDevice[] = []
  function add(id: string, name: string, args: string[] | null) {
    if (!args) return
    const device = { id: 'audio:' + id, name }
    microphoneInputs.set(device, args)
    devices.push(device)
  }
  const platform = os.platform()
  if (platform === 'linux') {
    // Let the host's mixer choose the configured recording input. Do not list
    // monitor sources or allow clients to supply Pulse server addresses.
    const formats = await probe(['-devices'], 'audio')
    if (/^\s*D[E. ]?\s+pulse\b/m.test(formats)) {
      add('pulse', 'Standardmikrofon (PulseAudio / PipeWire)', ['-f', 'pulse', '-i', 'default'])
    }
    if (/^\s*D[E. ]?\s+alsa\b/m.test(formats)) {
      add('alsa', 'Standardmikrofon (ALSA)', ['-f', 'alsa', '-i', 'default'])
    }
    if (!devices.length) throw new Error(unsupported.audio)
    return devices
  }
  if (platform !== 'win32' && platform !== 'darwin') throw new Error(unsupported.audio)
  const inputs = platform === 'win32'
    ? directShow(await probe(['-f', 'dshow', '-list_devices', 'true', '-i', 'dummy'], 'audio'), 'audio')
    : avFoundation(await probe(['-f', 'avfoundation', '-list_devices', 'true', '-i', ''], 'audio'), 'audio')
  for (const device of inputs) add(device.id, device.name, input(device, 'audio'))
  return devices
}

// Only pass a server-enumerated device here. No client-supplied FFmpeg options,
// paths, or URLs are accepted. Audio has its own process so it can be stopped
// without restarting video, or fail without interrupting the picture.
export function captureHostCamera(device: HostDevice, onFrame: (jpeg: Buffer) => void,
  onError: (message: string) => void): () => void {
  return capture(device, 'video', onFrame, onError)
}

export function captureHostMicrophone(device: HostDevice, onAudio: (pcm: Buffer) => void,
  onError: (message: string) => void): () => void {
  return capture(device, 'audio', onAudio, onError)
}

const pcmBytes = 16_000 * 2 * 40 / 1000 // 40 ms, 16-bit mono

function capture(device: HostDevice, medium: Medium, onFrame: (frame: Buffer) => void,
  onError: (message: string) => void): () => void {
  let stopped = false
  const audio = medium === 'audio'
  const source = audio ? microphoneInputs.get(device) : input(device, 'video')
  if (!source) {
    queueMicrotask(() => {
      if (!stopped) onError(audio ? 'Ungültiges Mikrofon. Bitte aktualisiere die Mikrofonliste.'
        : 'Ungültige Kamera. Bitte aktualisiere die Kameraliste.')
    })
    return () => { stopped = true }
  }
  const child = run(audio ? [
    '-loglevel', 'error', '-probesize', '32', '-analyzeduration', '1', ...source,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1', '-ac', '1', '-ar', '16000',
    '-c:a', 'pcm_s16le', '-flush_packets', '1', '-f', 's16le', 'pipe:1',
  ] : [
    '-loglevel', 'error', ...source, '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
    '-vf', "fps=8,scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-threads:v', '1', '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '6',
    '-flush_packets', '1', '-f', 'image2pipe', 'pipe:1',
  ])
  let stderr = ''
  let pending = Buffer.alloc(0)
  const timer = setTimeout(() => fail(audio ? 'Kein Ton empfangen. Prüfe das Mikrofon am Server-PC.'
    : 'Kein Kamerabild empfangen. Prüfe die Kamera und starte sie erneut.'), audio ? 8_000 : 12_000)
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    pending = Buffer.alloc(0)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  function fail(problem: string) {
    if (stopped) return
    stop()
    onError(problem)
  }
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4096) })
  const failed = (error?: NodeJS.ErrnoException) => fail(message(stderr, medium, error))
  child.once('error', failed)
  child.stdout.once('error', failed)
  child.stderr.once('error', failed)
  child.once('close', () => failed())
  child.stdout.on('data', (chunk: Buffer) => {
    if (stopped) return
    pending = Buffer.concat([pending, chunk])
    if (audio) {
      while (!stopped && pending.length >= pcmBytes) {
        const frame = pending.subarray(0, pcmBytes)
        pending = pending.subarray(pcmBytes)
        timer.refresh()
        onFrame(frame)
      }
      return
    }
    // A pipe chunk may contain part of a marker or several complete frames.
    while (!stopped && pending.length >= 2) {
      const start = pending.indexOf(startMarker)
      if (start < 0) {
        pending = pending.subarray(-1)
        break
      }
      pending = pending.subarray(start)
      const end = pending.indexOf(endMarker, 2)
      if ((end < 0 ? pending.length : end + 2) > maxFrame) return fail('Das Kamerabild ist zu groß.')
      if (end < 0) break
      const frame = pending.subarray(0, end + 2)
      pending = pending.subarray(end + 2)
      timer.refresh()
      onFrame(frame)
    }
  })
  return stop
}
