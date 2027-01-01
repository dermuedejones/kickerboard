import { useEffect, useState } from 'react'
import { AccessUrl, shareAddresses } from './AccessUrl'
import { LoginCard } from './LoginCard'
import { gamePath, isTunnelHost, shareChoices, unavailable, validatedAddresses, type ShareAddresses, type ShareChoice } from './shareUrls'
import { Dialog, Select, useApp } from './ui'

async function gameAddresses():Promise<ShareAddresses> {
  try {
    const response = await fetch('/api/share-addresses',{
      cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(1800),
    })
    if (response.ok && response.headers.get('Content-Type')?.startsWith('application/json')) return validatedAddresses(await response.json())
  } catch { /* Older servers and offline hubs still support the current URL. */ }
  return unavailable
}

export async function gameChoices(admin:boolean) {
  // The VPN must keep the hub's external LAN origin. /api/network may
  // advertise an internal port used only between Nginx and Kickerboard.
  const [hub,lan] = await Promise.all([gameAddresses(),
    admin && !isTunnelHost(location.hostname) ? shareAddresses() : []])
  return shareChoices(location.origin,hub,lan)
}

export function GameQr({choices,path,player}:{
  choices:ShareChoice[],path:string,player?:{name:string,expiresAt:number|null}
}) {
  const [selected,setSelected] = useState('')
  const choice = choices.find(item=>item.origin===selected) ?? choices[0]
  const url = choice.origin + path
  const title = player ? 'Zugangslink' : 'Spiellink'
  const {hostname} = new URL(choice.origin)
  const vpn = isTunnelHost(hostname)
  const local = ['localhost','127.0.0.1','[::1]'].includes(hostname)
  return <>
    {choices.length > 2 && <label className="field">Adresse für {player ? 'den Spielerzugang' : 'das Spiel'}
      <Select label={'Netzwerkadresse für '+title} value={selected} onChange={setSelected}>
        {choices.map(({origin,label},i)=><option key={i || 'auto'} value={i ? origin : ''}>
          {label} · {new URL(origin).host}
        </option>)}
      </Select>
    </label>}
    {vpn && <p className="hint small">Vor dem Öffnen WireGuard verbinden.{hostname !== '10.77.0.1' && ' Falls der Name nicht funktioniert, wähle die IP-Adresse.'}</p>}
    {local && <p className="alert">Diese Adresse funktioniert nur auf dem Server-PC. Öffne Kickerboard über die Adresse im Heimnetz.</p>}
    <LoginCard key={'qr-'+url} url={url} name={player?.name ?? 'Mitspielen'} expiresAt={player?.expiresAt ?? null}
      kind={player ? 'player' : 'game'}/>
    <AccessUrl key={'link-'+url} url={url} title={title}/>
  </>
}

export function GameShare() {
  const {session} = useApp()
  const [choices,setChoices] = useState<ShareChoice[]>([])
  useEffect(()=>{
    let active = true
    gameChoices(session.admin).catch(()=>gameChoices(false)).then(items=>{if (active) setChoices(items)})
    return ()=>{active=false}
  },[session.admin])
  return <Dialog title="Spiel teilen" hint="Der Link öffnet die aktuelle Spielansicht. Er enthält keine Anmeldung.">
    {choices.length ? <GameQr choices={choices} path={gamePath(new URL(location.href))}/> :
      <p className="hint" role="status">Adressen werden geprüft …</p>}
  </Dialog>
}
