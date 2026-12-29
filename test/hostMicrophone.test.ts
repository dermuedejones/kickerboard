import assert from 'node:assert/strict'
import childProcess, { type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import os from 'node:os'
import { PassThrough } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { captureHostMicrophone, listHostMicrophones } from '../src/hostCamera.ts'

// Never open a real microphone. In the integration case below FFmpeg's input
// is replaced with a generated sine wave before the process is launched.
class FakeProcess extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: string | null = null
  args: string[]
  constructor(args: string[]) {
    super()
    this.args = args
  }
  kill(signal: string) {
    this.signalCode = signal
    this.emit('close')
  }
  finish(message: string) {
    this.stderr.write(message)
    this.exitCode = 1
    this.emit('close')
  }
}

function simulate(t: TestContext, platform: NodeJS.Platform, listing?: string) {
  const processes: FakeProcess[] = []
  t.mock.method(os, 'platform', () => platform)
  t.mock.method(childProcess, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    assert.equal(file, process.env.FFMPEG_PATH?.trim() || 'ffmpeg')
    assert.equal(options.shell, false)
    const child = new FakeProcess(args)
    processes.push(child)
    if (listing !== undefined && processes.length === 1) queueMicrotask(() => child.finish(listing))
    return child
  })
  return processes
}

const noData = () => assert.fail('Unexpected audio')

test('DirectShow uses an enumerated microphone, including duplicates and private aliases', async t => {
  const children = simulate(t, 'win32', `
    [dshow @ 00] "USB Webcam" (video)
    [dshow @ 00] "Desk & Mic" (audio)
    [dshow @ 00] "Desk & Mic" (audio)
    [dshow @ 00] "Mic: table" (audio)
    [dshow @ 00]   Alternative name "@device_cm_private"
    [dshow @ 00] "Mic:video=other" (audio)
  `)
  const devices = await listHostMicrophones()
  assert.deepEqual(devices.map(d => d.name), ['Desk & Mic', 'Desk & Mic', 'Mic: table'])
  assert.notEqual(devices[0].id, devices[1].id)
  assert.ok(!JSON.stringify(devices).includes('device_cm_private'))
  assert.equal(children.length, 1)
  const errors: string[] = []
  captureHostMicrophone({ ...devices[0], name:'bogus' }, noData, message => errors.push(message))
  await Promise.resolve()
  assert.match(errors[0], /Ungültiges Mikrofon/)
  assert.equal(children.length, 1)
  const stop = captureHostMicrophone(devices[1], noData, assert.fail)
  const { args } = children[1]
  assert.equal(args[args.indexOf('-i') + 1], 'audio=Desk & Mic')
  assert.equal(args[args.indexOf('-audio_device_number') + 1], '1')
  assert.ok(args.includes('-vn'))
  assert.equal(args.at(-1), 'pipe:1')
  stop()
  const close = captureHostMicrophone(devices[2], noData, assert.fail)
  assert.ok(children[2].args.includes('audio=@device_cm_private'))
  close()
})

test('legacy DirectShow headings do not expose video inputs as microphones', async t => {
  simulate(t, 'win32', `
    [dshow @ 00] DirectShow video devices (some may be both video and audio devices)
    [dshow @ 00] "USB Webcam"
    [dshow @ 00] DirectShow audio devices
    [dshow @ 00] "USB Mic"
  `)
  assert.deepEqual((await listHostMicrophones()).map(d => d.name), ['USB Mic'])
})

test('AVFoundation opens audio only and reassembles odd pipe fragments into 40 ms frames', async t => {
  const children = simulate(t, 'darwin', `
    [AVFoundation indev @ 0] AVFoundation video devices:
    [AVFoundation indev @ 0] [0] FaceTime HD Camera
    [AVFoundation indev @ 0] AVFoundation audio devices:
    [AVFoundation indev @ 0] [2] MacBook Microphone
  `)
  const devices = await listHostMicrophones()
  assert.deepEqual(devices.map(d => d.name), ['MacBook Microphone'])
  const frames: Buffer[] = []
  const stop = captureHostMicrophone(devices[0], pcm => frames.push(pcm), assert.fail)
  const child = children[1]
  assert.equal(child.args[child.args.indexOf('-i') + 1], 'none:2')
  const pcm = Buffer.from(Array.from({ length: 3 * 1280 + 1 }, (_, i) => i % 251))
  child.stdout.write(pcm.subarray(0, 3))
  child.stdout.write(pcm.subarray(3, 1279))
  assert.equal(frames.length, 0)
  child.stdout.write(pcm.subarray(1279))
  stop()
  stop()
  child.stdout.write(pcm)
  assert.equal(child.signalCode, 'SIGKILL')
  assert.deepEqual(frames.map(f => f.length), [1280,1280,1280])
  assert.deepEqual(Buffer.concat(frames), pcm.subarray(0, -1))
})

test('Linux lists supported capture backends and terminates failed or stalled audio', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const children = simulate(t, 'linux', ' DE pulse Pulse\n D  alsa ALSA\n E jack JACK')
  const devices = await listHostMicrophones()
  assert.equal(devices.length, 2)
  const errors: string[] = []
  const report = (message: string) => errors.push(message)
  captureHostMicrophone(devices[0], noData, report)
  assert.ok(children[1].args.includes('pulse'))
  assert.ok(children[1].args.includes('default'))
  children[1].finish('Permission denied')
  assert.match(errors[0], /Mikrofonzugriff/)
  captureHostMicrophone(devices[1], noData, report)
  assert.ok(children[2].args.includes('alsa'))
  t.mock.timers.tick(8_000)
  assert.equal(children[2].signalCode, 'SIGKILL')
  assert.match(errors[1], /Kein Ton/)
  children[2].finish('error')
  assert.equal(errors.length, 2)
})

test('Linux output-only support does not advertise an input', async t => {
  simulate(t, 'linux', '  E pulse Pulse\n  E alsa ALSA')
  await assert.rejects(listHostMicrophones(), /Mikrofonzugriff/)
})

test('FFmpeg converts one second of synthetic stereo at 48 kHz to mono s16le at 16 kHz', async t => {
  const executable = process.env.FFMPEG_PATH?.trim() || 'ffmpeg'
  if (childProcess.spawnSync(executable, ['-version'], { timeout: 5000 }).status !== 0) {
    return t.skip('FFmpeg ist nicht installiert.')
  }
  const spawn = childProcess.spawn
  simulate(t, 'linux', ' DE pulse Pulse')
  const [device] = await listHostMicrophones()
  t.mock.method(childProcess, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    const input = args.indexOf('-f')
    assert.deepEqual(args.slice(input, input + 4), ['-f', 'pulse', '-i', 'default'])
    args.splice(input, 4, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1,aformat=channel_layouts=stereo')
    assert.equal(args.filter(arg => arg === '-i').length, 1)
    return spawn(file, args, options)
  })
  const frames: Buffer[] = []
  await new Promise<void>(resolve => {
    captureHostMicrophone(device, pcm => frames.push(pcm), () => resolve())
  })
  assert.equal(frames.length, 25)
  const audio = Buffer.concat(frames)
  assert.equal(audio.length, 32000)
  let crossings = 0
  for (let i = 2; i < audio.length; i += 2) {
    if (audio.readInt16LE(i-2) <= 0 && audio.readInt16LE(i) > 0) crossings++
  }
  assert.ok(Math.abs(crossings - 440) <= 1)
})
