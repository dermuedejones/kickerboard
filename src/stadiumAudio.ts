import type { Cue } from './arenaEvents'

// One audio context on the display where the operator explicitly enables it.
// Decode short local samples once. The newest cue replaces any pending one.
export class StadiumAudio {
  private ctx:AudioContext
  private master:GainNode
  private buffers=new Map<Cue,Promise<AudioBuffer>>()
  private active?:AudioBufferSourceNode
  private request=0

  constructor(volume:number) {
    this.ctx=new AudioContext()
    this.master=this.ctx.createGain()
    this.master.gain.value=volume/100
    this.master.connect(this.ctx.destination)
  }

  private load(cue:Cue) {
    let buffer=this.buffers.get(cue)
    if (!buffer) {
      buffer=fetch('/sounds/'+cue+'.mp3',{signal:AbortSignal.timeout(6000)}).then(async response=>{
        if (!response.ok) throw Error()
        return this.ctx.decodeAudioData(await response.arrayBuffer())
      }).catch(e=>{this.buffers.delete(cue);throw e})
      this.buffers.set(cue,buffer)
    }
    return buffer
  }

  async enable() {
    // Call resume synchronously from the switch gesture, including on iOS.
    const ready=this.ctx.resume()
    await Promise.all([ready,this.load('intro'),this.load('goal'),this.load('win')])
  }

  volume(value:number) {
    this.master.gain.setTargetAtTime(value/100,this.ctx.currentTime,.015)
  }

  async play(cue:Cue) {
    this.stop()
    const n=this.request
    const started=performance.now()
    const buffer=await this.load(cue)
    if (n!==this.request || document.hidden || performance.now()-started>600) return
    if (this.ctx.state!=='running') throw Error()
    const source=this.ctx.createBufferSource()
    source.buffer=buffer
    source.connect(this.master)
    source.onended=()=>{
      source.disconnect()
      if (this.active===source) this.active=undefined
    }
    source.start()
    this.active=source
  }

  stop() {
    this.request++
    if (this.active) {
      const now=this.ctx.currentTime
      // An extremely short ramp avoids a click when a goal interrupts the intro.
      const level=this.master.gain.value
      this.master.gain.cancelScheduledValues(now)
      this.master.gain.setValueAtTime(level,now)
      this.master.gain.linearRampToValueAtTime(0,now+.016)
      this.master.gain.linearRampToValueAtTime(level,now+.032)
      this.active.stop(now+.016)
      this.active=undefined
    }
  }

  close() {
    this.stop()
    void this.ctx.close().catch(()=>{})
  }
}
