// Integrate each 16 kHz sample over native input samples. The integer phase
// carries across render blocks, including at non-integral ratios like 44.1 kHz.
const rate = 16000
class TableMicrophone extends AudioWorkletProcessor {
  constructor() {
    super()
    this.remaining = sampleRate
    this.sum = 0
    this.packet = new DataView(new ArrayBuffer(3200)) // 100 ms of mono s16le
    this.offset = 0
    this.ready = true
    this.port.onmessage = () => { this.ready = true }
  }

  process(inputs) {
    const channel = inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      let units = rate
      while (units > 0) {
        const weight = Math.min(units, this.remaining)
        this.sum += channel[i] * weight
        units -= weight
        this.remaining -= weight
        if (this.remaining) continue
        const sample = Math.round(this.sum / sampleRate * 32768)
        this.packet.setInt16(this.offset, Math.max(-32768, Math.min(32767, sample)), true)
        this.offset += 2
        this.remaining = sampleRate
        this.sum = 0
        if (this.offset === this.packet.byteLength) {
          // A busy or backgrounded tab must not accumulate private audio.
          if (this.ready) {
            this.port.postMessage({ pcm: this.packet.buffer, time: currentTime })
            this.ready = false
          }
          this.offset = 0
        }
      }
    }
    // Leave the entire output silent. There is no local monitoring.
    return true
  }
}

registerProcessor('kickerboard-microphone', TableMicrophone)
