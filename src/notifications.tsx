import { useEffect, useState } from 'react'
import { Bell, BellRing, ChevronRight } from 'lucide-react'
import { shortName, useApp } from './ui'
import { Dismissible } from './Dismissible'
import { DeleteGameButton } from './DeleteGame'
import type { Match, Tournament } from './types'
import { ScoreEditor } from './ScoreEditor'
import { EncounterHint } from './EncounterHint'
import { queued } from './schedule'
import { displayName } from './policy'
import './notifications.css'

type PushState = {publicKey:string,subscribed:boolean}

async function pushApi(method='GET',subscription?:PushSubscription):Promise<PushState> {
  const res = await fetch('/api/push',{method,signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json'},body:subscription?JSON.stringify({subscription}):undefined})
  const result = await res.json()
  if (!res.ok) throw new Error(result.error || 'Der Server konnte den Spielaufruf nicht speichern.')
  return result
}

function unavailable() {
  if (!window.isSecureContext) return 'Nutze für Push die HTTPS-Adresse aus dem Startfenster. Eine lokale IP reicht aus. Die Turnierleitung startet den Server mit .\\Start.ps1 -Https und hilft beim Einrichten des Zertifikats. Im offenen Tab siehst du den Spielaufruf auch über HTTP.'
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1)
  if (ios && !window.matchMedia('(display-mode: standalone)').matches && !(navigator as Navigator & {standalone?:boolean}).standalone)
    return 'Füge Kickerboard in Safari über „Teilen“ zum Home-Bildschirm hinzu und öffne es dort. Verbinde dein Profil in der App, um Push zu aktivieren.'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return 'Dieser Browser unterstützt kein Web Push. In der geöffneten App siehst du deinen Spielaufruf trotzdem.'
  if (Notification.permission==='denied') return 'Benachrichtigungen sind gesperrt. Erlaube sie in den Website-Einstellungen deines Browsers.'
  return ''
}

function serverKey(encoded:string) {
  const raw = atob(encoded.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(encoded.length/4)*4,'='))
  return Uint8Array.from(raw,c=>c.charCodeAt(0))
}

export function PushPreference() {
  const [settings,setSettings] = useState<PushState>()
  const [problem,setProblem] = useState('')
  const [busy,setBusy] = useState<'change'|'test'|null>(null)
  const [tested,setTested] = useState(false)
  const [unsupported,setUnsupported] = useState(unavailable)
  async function check() {
    try {
      setProblem('')
      const current = await pushApi()
      if (current.subscribed && !unsupported) {
        const registration = await navigator.serviceWorker.getRegistration()
        if (!await registration?.pushManager.getSubscription()) current.subscribed = false
      }
      setSettings(current)
    } catch { setProblem('Der Push-Status konnte nicht geladen werden.') }
  }
  useEffect(()=>{ void check() },[])
  async function change() {
    if (!settings || busy) return
    setBusy('change')
    setProblem('')
    setTested(false)
    try {
      if (settings.subscribed) {
        setSettings(await pushApi('DELETE'))
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration()
          const sub = await reg?.pushManager?.getSubscription()
          await sub?.unsubscribe()
        }
        return
      }
      // Request permission only on an explicit click, including on iOS.
      const permission = await Notification.requestPermission()
      if (permission!=='granted') {
        setUnsupported(unavailable())
        if (permission==='default') setProblem('Zum Aktivieren musst du Benachrichtigungen zulassen.')
        return
      }
      try {
        await navigator.serviceWorker.register('/sw.js')
      } catch {
        setProblem('Der Browser konnte den Dienst für Push nicht starten. Prüfe, ob die Seite ohne Zertifikatswarnung lädt und der Browser Service Worker erlaubt.')
        return
      }
      const registration = await navigator.serviceWorker.ready
      const manager = registration.pushManager
      const key = serverKey(settings.publicKey)
      let subscription = await manager.getSubscription()
      const current = subscription?.options?.applicationServerKey
      if (subscription && current && (current.byteLength!==key.length || key.some((byte,i)=>new Uint8Array(current)[i]!==byte))) {
        await subscription.unsubscribe()
        subscription = null
      }
      if (!subscription) subscription = await manager.subscribe({userVisibleOnly:true,applicationServerKey:key})
      setSettings(await pushApi('POST',subscription))
    } catch (e) {
      setProblem(e instanceof Error && !(e instanceof DOMException) && !(e instanceof TypeError)
        ? e.message : 'Push konnte nicht eingerichtet werden. Prüfe Internetverbindung und Browserfreigabe.')
    } finally {setBusy(null)}
  }
  async function sendTest() {
    if (busy || !settings?.subscribed) return
    setBusy('test')
    setProblem('')
    setTested(false)
    try {
      const response = await fetch('/api/push/test',{method:'POST',headers:{'Content-Type':'application/json'},
        body:'{}',signal:AbortSignal.timeout(10000)})
      const result = await response.json()
      if (response.ok && result.accepted) {
        setTested(true)
      } else {
        setProblem(result.error || 'Der Push-Test ist fehlgeschlagen.')
        if (response.status===409 || response.status===410) {
          // A different tab may already have registered a replacement.
          const current = await pushApi()
          setSettings(current)
          if (response.status===410 && !current.subscribed) {
            const reg = await navigator.serviceWorker.getRegistration()
            const sub = await reg?.pushManager.getSubscription()
            await sub?.unsubscribe()
          }
        }
      }
    } catch {setProblem('Der Push-Test ist fehlgeschlagen. Prüfe die Verbindung zum Server.')}
    finally {setBusy(null)}
  }
  const enabled = !!settings?.subscribed
  return <section className="push-pref">
    <h3>{enabled?<BellRing size={17}/>:<Bell size={17}/>}Spielaufruf</h3>
    <p>{unsupported || (enabled ? 'Push ist auf diesem Gerät aktiv. Du erhältst eine Nachricht, sobald du dran bist.' :
      'Erhalte eine Push-Nachricht, sobald du bei einem Turnier dran bist. Das klappt auch bei geschlossenem Tab.')}</p>
    {problem && <p className="alert" role="alert">{problem}</p>}
    {tested && <Dismissible className="push-success" role="status" label="Testbestätigung schließen" onDismiss={()=>setTested(false)}>
      <p>Der Push-Dienst hat den Test angenommen. Prüfe die Mitteilungen auf diesem Gerät.</p>
    </Dismissible>}
    {!settings && problem ? <button type="button" className="text-button" onClick={check}>Erneut versuchen</button> :
      (!unsupported || enabled) && <div className="push-actions">
        {enabled && !unsupported && <button type="button" className="btn primary" onClick={sendTest} disabled={!!busy}>
          {busy==='test'?'Test läuft …':'Push testen'}
        </button>}
        <button type="button" className={'btn '+(enabled?'outline':'primary')} onClick={change} disabled={!!busy || !settings}>
          {busy==='change'?'Wird gespeichert …':enabled?'Push deaktivieren':'Push aktivieren'}
        </button>
      </div>}
  </section>
}

export function TurnCall({playerId,t,match,inline=false}:{playerId:string,t:Tournament,match:Match,inline?:boolean}) {
  const {players,show} = useApp()
  // Keep just the last hidden match for this player and tournament in this tab.
  const storageKey = 'kicker-hidden-turn/'+playerId+'/'+t.id
  const [hidden,setHidden] = useState(()=>{
    try { return sessionStorage.getItem(storageKey)===match.id }
    catch { return false }
  })
  if (hidden) return null
  function dismiss() {
    setHidden(true)
    try { sessionStorage.setItem(storageKey,match.id) }
    catch { /* Still dismiss when browser storage is disabled. */ }
  }
  const team = (ids:string[])=>ids.map(id=>shortName(displayName(players.get(id)!))).join(' & ')
  return <Dismissible className="turn-call" label={'Spielaufruf schließen · '+t.name} onDismiss={dismiss}>
    <button className="turn-open" type="button" onClick={()=>show(<ScoreEditor t={t} match={match}/>)}>
      <BellRing size={inline?17:21}/><span><strong>Du bist dran!</strong>{!inline && <small>
        <span>{t.name}</span> · <span>{team(match.a)} gegen {team(match.b)}</span> · <EncounterHint match={match}/>
      </small>}</span>
      <span className="turn-link">Zum Ergebnis<ChevronRight size={17}/></span>
    </button>
    {!inline && <DeleteGameButton t={t} match={match}/>}
  </Dismissible>
}

export function currentTurn(t:Tournament, playerId:string) {
  if (t.finished || !t.players.includes(playerId)) return
  const next = queued(t)[0]
  return next && (next.a.includes(playerId) || next.b.includes(playerId)) ? next : undefined
}

export function TurnCalls({playerId,except}:{playerId:string,except?:string}) {
  const {data} = useApp()
  return <div aria-live="polite" className="turn-calls">{data.tournaments.map(t=>{
    if (t.id===except) return null
    const next = currentTurn(t,playerId)
    if (!next) return null
    return <TurnCall key={playerId+'/'+t.id+'/'+next.id} playerId={playerId} t={t} match={next}/>
  })}</div>
}
