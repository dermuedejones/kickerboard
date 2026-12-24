import assert from 'node:assert/strict'
import childProcess, { type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import { PassThrough } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { captureHostCamera, listHostCameras } from '../src/hostCamera.ts'

const unexpectedFrame = () => assert.fail('Unexpected frame')

// Keep every device and input synthetic, including on machines with real webcams.
class FakeProcess extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  killed = false
  exitCode: number | null = null
  signalCode: string | null = null
  args: string[]
  constructor(args: string[]) {
    super()
    this.args = args
  }
  kill(signal: string) {
    this.killed = true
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
  const children: FakeProcess[] = []
  t.mock.method(os, 'platform', () => platform)
  t.mock.method(childProcess, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    assert.equal(file, process.env.FFMPEG_PATH?.trim() || 'ffmpeg')
    assert.equal(options.shell, false)
    const child = new FakeProcess(args)
    children.push(child)
    if (listing !== undefined && children.length === 1) queueMicrotask(() => child.finish(listing))
    return child
  })
  return children
}

test('DirectShow lists only cameras and captures one named device without shell expansion', async t => {
  const name = 'USB HD & Studio (A)'
  const children = simulate(t, 'win32', `
    [dshow @ 000] "${name}" (video)
    [dshow @ 000]   Alternative name "@device_pnp_path"
    [dshow @ 000] "${name}" (video)
    [dshow @ 000] "Mikrofon" (audio)
    Error opening input file dummy.
  `)
  const devices = await listHostCameras()
  assert.equal(children.length, 1)
  assert.ok(children[0].args.includes('-list_devices'))
  assert.deepEqual(devices.map(d => d.name), [name, name])
  assert.notEqual(devices[0].id, devices[1].id)
  const stop = captureHostCamera(devices[1], unexpectedFrame, assert.fail)
  const { args } = children[1]
  assert.equal(args[args.indexOf('-i') + 1], 'video=' + name)
  assert.equal(args[args.indexOf('-video_device_number') + 1], '1')
  assert.ok(args.includes('-an'))
  assert.equal(args.at(-1), 'pipe:1')
  stop()
  assert.ok(children[1].killed)
})

test('legacy DirectShow output with separate audio and video headings is supported', async t => {
  simulate(t, 'win32', `
    [dshow @ 123] DirectShow video devices (some may be both video and audio devices)
    [dshow @ 123]  "Webcam"
    [dshow @ 123]    Alternative name "device_1"
    [dshow @ 123] DirectShow audio devices
    [dshow @ 123]  "Audio"
  `)
  assert.deepEqual((await listHostCameras()).map(d => d.name), ['Webcam'])
})

test('DirectShow uses a private alias for display names containing an audio separator', async t => {
  const children = simulate(t, 'win32', `
    [dshow @ 123] "HD Camera: Desk" (video)
    [dshow @ 123]   Alternative name "@device_pnp_serial"
  `)
  const [device] = await listHostCameras()
  assert.ok(!JSON.stringify(device).includes('device_pnp_serial'))
  const stop = captureHostCamera(device, unexpectedFrame, assert.fail)
  assert.ok(children[1].args.includes('video=@device_pnp_serial'))
  stop()
})

test('AVFoundation excludes screen capture and audio inputs', async t => {
  const children = simulate(t, 'darwin', `
    [AVFoundation indev @ 0] AVFoundation video devices:
    [AVFoundation indev @ 0] [2] FaceTime HD Camera
    [AVFoundation indev @ 0] [3] Capture screen 0
    [AVFoundation indev @ 0] AVFoundation audio devices:
    [AVFoundation indev @ 0] [0] MacBook Microphone
  `)
  const cameras = await listHostCameras()
  assert.deepEqual(cameras.map(d => d.name), ['FaceTime HD Camera'])
  const stop = captureHostCamera(cameras[0], unexpectedFrame, assert.fail)
  assert.ok(children[1].args.includes('2:none'))
  stop()
})

test('Linux lists numbered V4L2 devices without opening them and reconstructs split JPEGs', async t => {
  const children = simulate(t, 'linux', ' DE video4linux2,v4l2 Video4Linux2 output device')
  t.mock.method(fs, 'readdir', async () => ['video1', 'tty', 'video-x', 'video2'])
  t.mock.method(fs, 'readFile', async (path: string) => {
    if (!path.includes('video1')) throw new Error('unavailable')
    return 'Webcam\n'
  })
  const devices = await listHostCameras()
  assert.deepEqual(devices.map(d => d.name), ['Webcam (video1)', 'video2'])
  assert.equal(children.length, 1)
  const frames: Buffer[] = []
  const stop = captureHostCamera(devices[0], frame => frames.push(frame), assert.fail)
  const child = children[1]
  assert.ok(child.args.includes('/dev/video1'))
  const jpeg = Buffer.from([255, 216, 1, 2, 3, 255, 217])
  child.stdout.write(Buffer.from([0, 0, 255]))
  child.stdout.write(jpeg.subarray(1, -1))
  child.stdout.write(Buffer.concat([jpeg.subarray(-1), jpeg, jpeg]))
  stop()
  stop()
  child.stdout.write(jpeg)
  assert.deepEqual(frames, [jpeg, jpeg, jpeg])
  assert.ok(child.killed)
})

test('capture errors are reported once, and stalled enumeration and capture are killed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const children = simulate(t, 'linux')
  const device = { id: 'v4l2:0', name: 'Test' }
  const errors: string[] = []
  const report = (message: string) => errors.push(message)
  captureHostCamera(device, unexpectedFrame, report)
  children[0].finish('Device or resource busy')
  assert.match(errors[0], /belegt/)
  const list = listHostCameras()
  t.mock.timers.tick(8_000)
  await assert.rejects(list, /dauert zu lange/)
  assert.ok(children[1].killed)
  captureHostCamera(device, unexpectedFrame, report)
  t.mock.timers.tick(12_000)
  assert.ok(children[2].killed)
  assert.match(errors[1], /Kein Kamerabild/)
  captureHostCamera({ ...device, id: 'bad' }, unexpectedFrame, report)
  await Promise.resolve()
  assert.equal(children.length, 3)
  assert.match(errors[2], /Ungültige Kamera/)
  assert.equal(errors.length, 3)
})

test('a missing FFmpeg executable produces a helpful error', async t => {
  const children = simulate(t, 'win32')
  const list = listHostCameras()
  children[0].emit('error', { code: 'ENOENT' })
  children[0].finish('')
  await assert.rejects(list, /FFMPEG_PATH/)
})

test('real FFmpeg converts a synthetic 24 fps source to 8 correctly sized JPEGs', async t => {
  const executable = process.env.FFMPEG_PATH?.trim() || 'ffmpeg'
  if (childProcess.spawnSync(executable, ['-version'], { timeout: 5000 }).status !== 0) {
    return t.skip('FFmpeg ist nicht installiert.')
  }
  const spawn = childProcess.spawn
  t.mock.method(os, 'platform', () => 'linux')
  t.mock.method(childProcess, 'spawn', (file: string, args: string[], options: SpawnOptions) => {
    const input = args.indexOf('-f')
    assert.equal(args[input + 1], 'v4l2')
    args.splice(input, 4, '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=1')
    assert.ok(!args.some(arg => arg.includes('/dev/')))
    return spawn(file, args, options)
  })
  const frames: Buffer[] = []
  // A finite test source closes the pipe after one second of synthetic video.
  await new Promise<void>(resolve => {
    captureHostCamera({ id: 'v4l2:0', name: 'Test' }, frame => frames.push(frame), () => resolve())
  })
  assert.equal(frames.length, 8)
  for (const frame of frames) {
    assert.equal(frame.readUInt16BE(), 0xffd8)
    assert.equal(frame.readUInt16BE(frame.length - 2), 0xffd9)
    const header = frame.indexOf(Buffer.from([0xff, 0xc0]))
    assert.ok(header > 0)
    assert.equal(frame.readUInt16BE(header + 5), 540)
    assert.equal(frame.readUInt16BE(header + 7), 960)
  }
})
