import { useEffect, useState } from 'react'
import { ChevronRight, Globe2, Link2, RotateCcw } from 'lucide-react'
import { httpHost, webOrigin } from './networkUrls'
import { Actions, Dialog, useApp } from './ui'
import './networkSettings.css'

type Settings = {
  hostname:string
  revision:number
  protocol:'http'|'https'
  port:number
  automaticOrigin:string
  automaticPreferred:boolean
  sharedOrigin?:string
  httpsOrigin?:string
  suggestions:string[]
}

function previewOrigin(settings:Settings, hostname:string) {
  if (['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
    return hostname ? webOrigin(settings.protocol,hostname,settings.port) : settings.automaticOrigin
  }
  // Match shareAddresses even when a reverse proxy changes the protocol or port.
  const url = new URL(location.origin)
  if (hostname) url.hostname = hostname
  else if (settings.automaticPreferred) url.hostname = new URL(settings.automaticOrigin).hostname
  return url.origin
}

export function NetworkSettingsButton() {
  const {show} = useApp()
  return <button type="button" className="branding-settings network-settings-open"
    aria-label="Hauptadresse" aria-haspopup="dialog" onClick={()=>show(<NetworkSettings/>)}>
    <Globe2 size={24}/>
    <span>Hauptadresse<small>Hostname für Zugangslinks und QR-Codes</small></span><ChevronRight size={18}/>
  </button>
}

function NetworkSettings() {
  const {session,busy,action} = useApp()
  const owner = session.admin && !session.playerId
  const [settings,setSettings] = useState<Settings>()
  const [input,setInput] = useState('')
  const [failed,setFailed] = useState(false)
  const [attempt,setAttempt] = useState(0)

  useEffect(()=>{
    if (!owner) return
    const controller = new AbortController()
    fetch('/api/network/settings', {cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])})
      .then(async response=>{
        if (!response.ok) throw new Error()
        const result:Settings = await response.json()
        if (controller.signal.aborted) return
        setInput(result.hostname)
        setSettings(result)
      })
      .catch(()=>{ if (!controller.signal.aborted) setFailed(true) })
    return ()=>controller.abort()
  },[owner,attempt])

  if (!owner) return null
  if (!settings) return <Dialog title="Hauptadresse">
    {failed ? <>
      <p className="alert" role="alert">Die Netzwerkeinstellungen konnten nicht geladen werden.</p>
      <Actions><button type="button" className="btn primary" onClick={()=>{
        setFailed(false)
        setAttempt(n=>n+1)
      }}>Erneut versuchen</button></Actions>
    </> : <p className="hint" role="status">Adresse wird geladen …</p>}
  </Dialog>

  let hostname = '', issue = ''
  try {
    hostname = httpHost(input.trim()) ?? ''
  } catch (error) {
    issue = error instanceof Error ? error.message : 'Bitte prüfe den Hostnamen.'
  }
  const preview = previewOrigin(settings,hostname)
  const shared = location.protocol === 'http:' ? settings.sharedOrigin :
    location.origin === settings.httpsOrigin ? settings.httpsOrigin : undefined
  const disabled = busy || !!issue || hostname === settings.hostname
  return <Dialog title="Hauptadresse" hint={shared ? 'Pi2help verwaltet die gemeinsame Adresse für Links und QR-Codes.' : 'Diese Adresse gilt auf allen Geräten für neue Zugangslinks und QR-Codes.'}>
    <form className="network-settings" onSubmit={async event=>{
      event.preventDefault()
      if (disabled) return
      await action('network/settings',{hostname,revision:settings.revision},'Hauptadresse gespeichert')
    }}>
      {shared && <>
        <div className="network-preview">
          <Link2 size={20}/><div><span>Automatisch · LAN + VPN</span><output>{shared}</output></div>
        </div>
        <p className="hint small">Den gemeinsamen Namen änderst du in Pi2help unter „Lokale Namen“. Hier legst du die separate Adresse für das Heimnetz fest.</p>
      </>}
      <div className="network-label">
        <label htmlFor="network-host">Haupt-Hostname</label>
        <button type="button" className="text-button" disabled={busy || !input} onClick={()=>setInput('')}>
          <RotateCcw size={14}/>Automatisch
        </button>
      </div>
      <input id="network-host" value={input} placeholder="kickerboard.local" inputMode="url"
        autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} disabled={busy}
        aria-invalid={!!issue} aria-describedby={issue ? 'network-error' : 'network-hint'}
        onChange={event=>setInput(event.target.value)}/>
      {issue && <p id="network-error" className="alert" role="alert">{issue}</p>}
      {!!settings.suggestions.length && <div className="network-suggestions" role="group" aria-label="Vorschläge">
        {settings.suggestions.map(name=><button type="button" key={name} disabled={busy}
          aria-pressed={name===hostname} onClick={()=>setInput(name)}>{name}</button>)}
      </div>}
      <div className="network-preview">
        <Link2 size={20}/>
        <div>
          <span>{shared ? 'Vorschau · Heimnetz' : 'Vorschau'}{!input.trim() && !shared && ' · Automatisch'}</span>
          <output aria-label="Vorschau der Hauptadresse">{issue ? '–' : preview || 'Adresse des aktuellen Geräts'}</output>
        </div>
      </div>
      <p className="hint small" id="network-hint">
        Der Name muss bereits über DNS oder Avahi erreichbar sein.{' '}
        {settings.protocol==='https' && 'Das HTTPS-Zertifikat muss für diesen Namen gelten. '}
        Öffne die Adresse vor dem Teilen auf einem zweiten Gerät im WLAN.
      </p>
      <Actions><button type="submit" className="btn primary" disabled={disabled}>Speichern</button></Actions>
    </form>
  </Dialog>
}
