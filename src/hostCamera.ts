import childProcess from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'

export type HostDevice = { id: string, name: string }

const missing = 'FFmpeg wurde nicht gefunden. Installiere FFmpeg auf dem Server-PC oder setze FFMPEG_PATH auf die ausführbare Datei.'
const unsupported = 'Diese FFmpeg-Version unterstützt den Kamerazugriff auf diesem System nicht.'
const unavailable = 'Die Kamera ist nicht verfügbar. Prüfe den Anschluss, die Kameraberechtigung und ob andere Apps die Kamera nutzen.'
const maxFrame = 1024 * 1024
const startMarker = Buffer.from([0xff, 0xd8])
const endMarker = Buffer.from([0xff, 0xd9])
// DirectShow treats ':' as an audio selector. Keep its alternative device path
// private when a camera's display name is unsuitable as an input argument.
const aliases = new WeakMap<HostDevice, string>()

function message(stderr: string, error?: NodeJS.ErrnoException) {
  if (error?.code === 'ENOENT') return missing
  if (error?.code === 'EACCES') return 'FFmpeg hat keine Ausführungsberechtigung. Prüfe FFMPEG_PATH und die Dateirechte.'
  if (/unknown input format|no such input format|unrecognized option/i.test(stderr)) return unsupported
  if (/permission denied|access denied|not authorized|operation not permitted/i.test(stderr)) {
    return 'Der Kamerazugriff wurde verweigert. Erlaube FFmpeg den Kamerazugriff auf dem Server-PC.'
  }
  if (/busy|already in use/i.test(stderr)) return 'Die Kamera ist belegt. Schließe andere Kamera-Apps und versuche es erneut.'
  return unavailable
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

function probe(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = run(args)
    let output = ''
    const timeout = setTimeout(() => {
      reject(new Error('Die Kamerasuche dauert zu lange. Prüfe FFmpeg und die angeschlossenen Kameras.'))
      child.kill('SIGKILL')
    }, 8_000)
    function collect(text: string) {
      if (output.length < 256 * 1024) output += text
    }
    child.stderr.setEncoding('utf8').on('data', collect)
    child.stdout.setEncoding('utf8').on('data', collect)
    child.once('error', error => reject(new Error(message(output, error))))
    // Both DirectShow and AVFoundation intentionally exit with an error after
    // printing the requested device list to stderr.
    child.once('close', () => {
      clearTimeout(timeout)
      const problem = message(output)
      if (problem !== unavailable) reject(new Error(problem))
      else resolve(output)
    })
  })
}

function directShow(output: string): HostDevice[] {
  const devices: HostDevice[] = []
  let video = false
  let previous: HostDevice | undefined
  for (const line of output.split(/\r?\n/)) {
    if (/DirectShow video devices/i.test(line)) video = true
    if (/DirectShow audio devices/i.test(line)) video = false
    const alias = /Alternative name "([^:]+)"\s*$/.exec(line)
    if (previous?.name.includes(':') && alias) aliases.set(previous, alias[1])
    previous = undefined
    const entry = /\]\s*"(.+)"\s*(?:\(([^)]+)\))?\s*$/.exec(line)
    if (!entry || !(entry[2] ? /\bvideo\b/i.test(entry[2]) : video)) continue
    const name = entry[1]
    // FFmpeg uses this zero-based occurrence number for identically named cameras.
    const index = devices.filter(d => d.name === name).length
    previous = { id: `dshow:${devices.length}:${index}`, name }
    devices.push(previous)
  }
  return devices
}

function avFoundation(output: string): HostDevice[] {
  const devices: HostDevice[] = []
  let video = false
  for (const line of output.split(/\r?\n/)) {
    if (/AVFoundation video devices:/i.test(line)) video = true
    if (/AVFoundation audio devices:/i.test(line)) video = false
    const entry = /\[(\d+)\]\s+(.+)$/.exec(line)
    if (video && entry && !/^Capture (screen|window)\b/i.test(entry[2])) {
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
      if (!/\b(video4linux2|v4l2)\b/.test(await probe(['-devices']))) throw new Error(unsupported)
      const names = await fs.readdir('/dev').catch(() => {
        throw new Error('Das Geräteverzeichnis /dev auf dem Server-PC ist nicht lesbar.')
      })
      return Promise.all(names.filter(name => /^video\d+$/.test(name)).map(async node => {
        const label = await fs.readFile('/sys/class/video4linux/' + node + '/name', 'utf8').catch(() => '')
        return { id: 'v4l2:' + node.slice(5), name: label.trim() ? `${label.trim()} (${node})` : node }
      }))
    }
    default: throw new Error(unsupported)
  }
}

function input(device: HostDevice): string[] | null {
  const direct = /^dshow:\d+:(\d+)$/.exec(device.id)
  if (direct && os.platform() === 'win32') {
    const alias = aliases.get(device)
    if (alias) return ['-f', 'dshow', '-i', 'video=' + alias]
    if (device.name.includes(':')) return null
    return ['-f', 'dshow', '-video_device_number', direct[1], '-i', 'video=' + device.name]
  }
  const mac = /^avfoundation:(\d+)$/.exec(device.id)
  if (mac && os.platform() === 'darwin') return ['-f', 'avfoundation', '-framerate', '30', '-i', mac[1] + ':none']
  const linux = /^v4l2:(\d+)$/.exec(device.id)
  if (linux && os.platform() === 'linux') return ['-f', 'v4l2', '-i', '/dev/video' + linux[1]]
  return null
}

// Only pass a server-enumerated device here. No client-supplied FFmpeg options,
// paths, or URLs are accepted. FFmpeg sends still images exclusively to stdout.
export function captureHostCamera(device: HostDevice, onFrame: (jpeg: Buffer) => void,
  onError: (message: string) => void): () => void {
  let stopped = false
  const source = input(device)
  if (!source) {
    queueMicrotask(() => { if (!stopped) onError('Ungültige Kamera. Bitte aktualisiere die Kameraliste.') })
    return () => { stopped = true }
  }
  const child = run([
    '-loglevel', 'error', ...source, '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
    '-vf', "fps=8,scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-threads:v', '1', '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '6',
    '-flush_packets', '1', '-f', 'image2pipe', 'pipe:1',
  ])
  let stderr = ''
  let pending = Buffer.alloc(0)
  const timer = setTimeout(() => fail('Kein Kamerabild empfangen. Prüfe die Kamera und starte sie erneut.'), 12_000)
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
  child.once('error', error => fail(message(stderr, error)))
  child.stdout.once('error', error => fail(message(stderr, error)))
  child.stderr.once('error', error => fail(message(stderr, error)))
  child.once('close', () => fail(message(stderr)))
  child.stdout.on('data', (chunk: Buffer) => {
    if (stopped) return
    pending = Buffer.concat([pending, chunk])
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
