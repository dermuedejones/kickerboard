import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/microphone-worklet.js', import.meta.url), 'utf8')

// Render the same native-sized blocks an AudioWorklet receives, without a
// microphone or any device permissions.
function setup(sampleRate: number) {
  const packets: Buffer[] = []
  class AudioWorkletProcessor {
    port = {
      onmessage: () => {},
      postMessage({pcm}: {pcm:ArrayBuffer}) { packets.push(Buffer.from(pcm.slice(0))) },
    }
  }
  type Encoder = AudioWorkletProcessor & { process(input:Float32Array[][], output:Float32Array[][]):boolean }
  let encoder: Encoder
  runInNewContext(source, {
    AudioWorkletProcessor, sampleRate, currentTime: 0,
    registerProcessor(name:string, Processor: new () => Encoder) {
      assert.equal(name,'kickerboard-microphone')
      encoder = new Processor()
    },
  })
  function render(value:number, count=sampleRate/10) {
    while (count > 0) {
      const size = Math.min(128,count)
      const output = new Float32Array(size)
      assert.equal(encoder.process([[new Float32Array(size).fill(value)]], [[output]]), true)
      assert.ok(output.every(n=>n===0))
      count -= size
    }
  }
  return {packets,render,ack:()=>encoder.port.onmessage()}
}

test('browser microphone emits 100 ms of little-endian 16 kHz PCM at different native sample rates, without monitoring', () => {
  for (const rate of [16000, 44100, 48000, 96000]) {
    const {packets,render,ack} = setup(rate)
    for (const [value,expected] of [[.5,16384],[-.25,-8192],[1,32767],[-1.2,-32768],[0,0]]) {
      render(value,rate/10-1)
      assert.equal(packets.length,0)
      render(value,1)
      const bytes=packets.shift()!
      assert.equal(bytes.length,3200)
      for (let i=0;i<bytes.length;i+=2) assert.equal(bytes.readInt16LE(i),expected)
      ack()
    }
  }
})

test('a suspended page does not accumulate microphone history on the worklet port', () => {
  const {packets,render,ack} = setup(48000)
  render(.25)
  render(.75,48000)
  assert.equal(packets.length,1)
  ack()
  render(-.25)
  assert.equal(packets.length,2)
  assert.equal(packets[1].readInt16LE(0),-8192)
})
