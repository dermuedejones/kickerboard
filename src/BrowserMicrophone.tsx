import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff } from 'lucide-react'
import { startMicrophone } from './microphone'
import { Select } from './ui'

type Props = {url:string, publisher:string, onMic:(active:boolean)=>void}

export function BrowserMicrophone({url,publisher,onMic}:Props) {
  const [inputs,setInputs] = useState<MediaDeviceInfo[]>([])
  const [selected,select] = useState('')
  const [phase,setPhase] = useState<'off'|'opening'|'on'>('off')
  const [error,setError] = useState('')
  const current = useRef<AbortController | null>(null)
  const endpoint = url + '/audio'

  useEffect(()=>{
    let mounted = true
    const list = () => {
      if (!navigator.mediaDevices.enumerateDevices) return
      void navigator.mediaDevices.enumerateDevices().then(items=>{
        if (!mounted) return
        const options = items.filter(d=>d.kind==='audioinput' && d.deviceId && d.deviceId!=='default' && d.label)
        setInputs(options)
        select(old=>options.some(d=>d.deviceId===old) ? old : '')
      }).catch(()=>{})
    }
    list()
    navigator.mediaDevices.addEventListener?.('devicechange',list)
    return ()=>{
      mounted = false
      navigator.mediaDevices.removeEventListener?.('devicechange',list)
    }
  },[phase])

  useEffect(()=>{
    const leave = () => current.current?.abort()
    window.addEventListener('pagehide',leave)
    return ()=>{
      window.removeEventListener('pagehide',leave)
      leave()
      onMic(false)
    }
  },[onMic])

  function mute(reason = '') {
    current.current?.abort()
    current.current = null
    setError(reason)
    setPhase('off')
    onMic(false)
  }

  async function enable() {
    if (current.current) return
    const request = new AbortController()
    current.current = request
    setError('')
    setPhase('opening')
    // Reserve a new audio channel for each explicit activation. If the user
    // cancels while PUT is in flight, release just that reservation on arrival.
    const key = fetch(endpoint, {method:'PUT', headers:{'X-Camera-Key':publisher},signal:AbortSignal.timeout(5000)})
      .then(async response=>{
        if (!response.ok) throw new Error('Das Mikrofon konnte nicht zugeschaltet werden.')
        const {key} = await response.json()
        const release = () => {
          void fetch(endpoint,{method:'DELETE',headers:{'X-Camera-Key':key},keepalive:true}).catch(()=>{})
        }
        if (request.signal.aborted) release()
        else request.signal.addEventListener('abort',release,{once:true})
        return key as string
      })
    const fail = (reason:string) => {
      if (request === current.current) mute(reason)
    }
    try {
      await startMicrophone(url,key,selected,fail,request.signal)
      if (request.signal.aborted) return
      setPhase('on')
      onMic(true)
    } catch (e) {
      if (!request.signal.aborted) fail(e instanceof Error ? e.message : 'Das Mikrofon konnte nicht gestartet werden.')
    }
  }

  const live = phase === 'on'
  return <div className={'camera-mic' + (live ? ' transmitting' : '')}>
    <div className="mic-label">
      {live ? <Mic size={19}/> : <MicOff size={19}/>}
      <div><strong>{live ? 'Mikrofon live' : 'Mikrofon an diesem Gerät'}</strong>
        <p>{live ? 'Der Ton läuft auch beim Wechsel zum Spielplan weiter.' :
          phase==='opening' ? 'Erlaube den Mikrofonzugriff im Browser.' :
          'Alle Zuschauer können mithören, sobald du das Mikrofon einschaltest.'}</p>
      </div>
    </div>
    {phase==='off' && inputs.length>0 && <Select label="Browser-Mikrofon" value={selected} onChange={select}>
      <option value="">Standardmikrofon</option>
      {inputs.map(d=><option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
    </Select>}
    {phase==='off' ? <button className="btn outline" onClick={enable}>Mikrofon einschalten</button>
      : <button className="btn outline" onClick={()=>mute()}>{live ? 'Mikrofon ausschalten' : 'Abbrechen'}</button>}
    {error && <p className="alert" role="alert">{error}</p>}
  </div>
}
