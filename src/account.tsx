import { useState } from 'react'
import { KeyRound, LogOut, Shield, ShieldCheck, ShieldOff, UserRound, UserRoundCheck, X } from 'lucide-react'
import { AccessUrl, AddressPicker, shareAddresses } from './AccessUrl'
import type { Player, Tournament } from './types'
import { Actions, Avatar, Confirm, Dialog, Person, Select, useApp } from './ui'
import { displayName, isOpen } from './policy'
import { demoId } from './seed'
import { PlayerEditor } from './players'

export function AccountButton({tournament}:{tournament?:Tournament}) {
  const {session,players,show} = useApp()
  const self = players.get(session.playerId || '')
  return <button className="btn profile-btn" aria-label="Mein Profil" onClick={() => show(self ? <PlayerEditor player={self}/> : <Access t={tournament}/>)}>
    {self ? <><Avatar player={self} size={26}/><span>{displayName(self)}</span></> : <><UserRound size={17}/>{session.pending ? 'Anfrage' : 'Mein Profil'}</>}
  </button>
}

export function Logout() {
  const {action,show,session} = useApp()
  return <button type="button" className="text-button delete" onClick={() => show(<Confirm title="Abmelden?" text={session.canAdmin ?
    'Du meldest dein Spielerprofil ab und verlierst den Admin-Zugriff. Um nur die Verwaltungsfunktionen auszublenden, schalte oben den Admin-Modus aus.' : session.admin ?
    'Um wieder Turniere zu verwalten, brauchst du den geheimen Admin-Link aus dem Startfenster.' :
    'Dein Profil bleibt erhalten. Für die nächste Anmeldung benötigst du einen Zugangslink oder die Freigabe der Turnierleitung.'}
    label="Abmelden" action={() => action('auth/logout',{},'Abgemeldet')}/>)}>
    <LogOut size={16}/>Abmelden
  </button>
}

export function AdminMode() {
  const {session,busy,action} = useApp()
  const enabled = session.admin
  const label = enabled ? 'Admin-Modus ausschalten' : 'Admin-Modus einschalten'
  return <button type="button" className="admin-toggle" aria-pressed={enabled} disabled={busy}
    title={label} aria-label={label} onClick={() => action('auth/admin-mode',{enabled:!enabled},
      enabled ? 'Spieleransicht aktiviert' : 'Admin-Modus aktiviert')}>
    {enabled ? <ShieldCheck size={17}/> : <Shield size={17}/>}Admin<i aria-hidden="true"/>
  </button>
}

// Installed apps can have a different cookie jar than the browser that opens a link.
// Extract just the invitation, so pasting a link never navigates away or changes profiles.
export function RedeemAdminLink() {
  const {session,players,busy,action} = useApp()
  const [url,setUrl] = useState('')
  const token = /#mitadmin\/([A-Za-z0-9_-]+)$/.exec(url.trim())?.[1]
  return <Dialog title="Admin-Link einlösen" hint={'Füge den persönlichen Admin-Link für „'+players.get(session.playerId!)?.name+'“ ein. Dein Spielerprofil bleibt verbunden.'}>
    <form onSubmit={e=>{
      e.preventDefault()
      if (token) action('auth/redeem-admin',{token},'Admin-Modus aktiviert')
    }}>
      <label className="field">Admin-Link<input value={url} autoComplete="off" type="text" onChange={e=>setUrl(e.target.value.trim())} placeholder="Link hier einfügen"/></label>
      {url && !token && <p className="alert">Bitte füge den vollständigen persönlichen Admin-Link ein.</p>}
      <Actions><button type="submit" className="btn primary" disabled={busy || !token}>Admin-Modus aktivieren</button></Actions>
    </form>
  </Dialog>
}

export function Access({t,player}:{t?:Tournament,player?:Player}) {
  const {data,players,action,show,session,busy} = useApp()
  const [id,setId] = useState(player?.id || '')
  const [note,setNote] = useState('')
  const [selected,setSelected] = useState('')
  const current = t && isOpen(t) ? t : undefined
  const available = data.tournaments.filter(isOpen).sort((a,b)=>Number(a.id===demoId)-Number(b.id===demoId))
  const tournament = current ?? available.find(item=>item.id===selected) ?? available[0]
  if (session.pending) return <Dialog title="Anfrage gesendet" hint={'Die Turnierleitung prüft deine Anfrage für „' + (players.get(session.pending)?.name || 'Spieler') + '“. Nach der Freigabe wirst du in diesem Browser automatisch angemeldet.'}>
    <Actions label="Schließen"><button className="btn outline" disabled={busy} onClick={() => action('auth/cancel',{},'Anfrage zurückgezogen')}>Anfrage zurückziehen</button></Actions>
  </Dialog>
  return <Dialog title={player ? 'Profil beanspruchen' : 'Mein Profil'}>
    {!player && <>
      <h3>Neu mitspielen</h3>
      {!current && tournament && <>
        {t && <p className="hint">Für „{t.name}“ ist die Anmeldung geschlossen. Wähle ein anderes Turnier.</p>}
        <Select label="Turnier auswählen" value={tournament.id} onChange={setSelected}>
          {available.map(item=><option key={item.id} value={item.id}>{item.name}{item.id===demoId && ' (Beispiel)'}</option>)}
        </Select>
      </>}
      {tournament ? <>
        <p className="hint">Lege dein Profil an und nimm an „{tournament.name}“ teil.</p>
        <button className="btn primary" onClick={() => show(<PlayerEditor register={tournament}/>)}>Registrieren</button>
      </> : <p className="hint">Die Anmeldung ist geschlossen. Die Turnierleitung kann dich hinzufügen.</p>}
      <hr/>
    </>}
    {data.players.length > 0 && <>
      <h3>Vorhandenes Profil</h3>
      <p className="hint">Wähle deinen Benutzernamen. Die Turnierleitung prüft deine Identität und schaltet diesen Browser frei.</p>
      <label className="field">Benutzername
        <Select label="Benutzername" value={id} onChange={setId}>
          <option value="">Profil wählen</option>
          {data.players.map(p=><option key={p.id} value={p.id}>{p.name}{p.nickname ? ' (' + p.nickname + ')' : ''}</option>)}
        </Select>
      </label>
      <label className="field">Hinweis an die Turnierleitung (optional)<input maxLength={160} value={note} onChange={e=>setNote(e.target.value)} placeholder="z. B. Ich stehe am roten Tisch"/></label>
      <Actions><button className="btn primary" disabled={!id || busy} onClick={()=>action('auth/claim',{playerId:id,note},'Anfrage an die Turnierleitung gesendet')}>Profil beanspruchen</button></Actions>
    </>}
    {!data.players.length && <Actions label="Schließen">{null}</Actions>}
  </Dialog>
}

export function Approvals() {
  const {session,busy,action,players} = useApp()
  if (!session.admin || !session.requests.length) return null
  return <div className="requests">
    <h3>Profilanfragen ({session.requests.length})</h3>
    <p className="hint">Prüfe den Benutzernamen persönlich. Die Freigabe beendet den bisherigen Profilzugang.</p>
    {session.requests.map(r => players.has(r.playerId) && <div className="claim-row" key={r.id}>
      <div><Person id={r.playerId} size={32}/><small>{players.get(r.playerId)!.name}{r.note && ' · ' + r.note}</small></div>
      <button className="icon-btn delete" disabled={busy} title="Ablehnen" aria-label="Ablehnen" onClick={()=>action('auth/resolve',{id:r.id,approve:false},'Anfrage abgelehnt')}><X size={18}/></button>
      <button className="btn primary" disabled={busy} onClick={()=>action('auth/resolve',{id:r.id,approve:true},'Profil freigegeben')}><UserRoundCheck size={16}/>Freigeben</button>
    </div>)}
  </div>
}

export function AdminLink({player}:{player:Player}) {
  const {session,show,action} = useApp()
  const [origins,setOrigins] = useState<string[]>([])
  const [origin,setOrigin] = useState(location.origin)
  const [fragment,setFragment] = useState('')
  const url = fragment && origin + fragment
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const grant = session.adminAccess?.find(item=>item.playerId===player.id)
  const active = grant && grant.active
  const pending = !active && (url || (grant && grant.pending))
  function revoke() {
    show(<Confirm title={active?'Admin-Zugriff entziehen?':'Admin-Link zurückziehen?'}
      text={'„'+player.name+'“ behält das Spielerprofil. Der Admin-Zugriff und offene Admin-Links für dieses Profil werden sofort ungültig.'}
      danger label={active?'Zugriff entziehen':'Link zurückziehen'}
      action={()=>action('auth/revoke-admin',{playerId:player.id},active?'Admin-Zugriff entzogen':'Admin-Link zurückgezogen')}/>)
  }
  async function create() {
    setBusy(true)
    setError('')
    try {
      const addresses = await shareAddresses()
      setOrigins(addresses)
      setOrigin(current=>addresses.includes(current) ? current : addresses[0])
      const res = await fetch('/api/auth/admin-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({playerId:player.id})})
      const link = await res.json()
      if (!res.ok) throw new Error(link.error)
      setFragment('/#mitadmin/' + link.token)
    } catch (e) {
      setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Der Admin-Link konnte nicht erstellt werden.')
    } finally {setBusy(false)}
  }
  return <div className="admin-invite">
    <h3><ShieldCheck size={17}/>{active?'Admin-Zugriff erteilt':'Admin-Zugriff'}</h3>
    <p className="hint small">{active ? 'Dieses Profil kann die Verwaltung in der aktuellen Spielersitzung ein- und ausschalten.' :
      'Erlaubt die Verwaltung aller Turniere und Spieler. Nur im passenden Spielerprofil einmalig innerhalb von 15 Minuten einlösbar.'}</p>
    {!active && <button className="text-button" type="button" disabled={busy} onClick={create}><KeyRound size={16}/>{pending?'Neuen Admin-Link erstellen':'Admin-Link erstellen'}</button>}
    {error && <p className="alert">{error}</p>}
    {url && !active && <>
      <p className="hint small">Nur an {player.name} weitergeben. Im Browser mit dem verbundenen Profil öffnen oder unter „Mein Profil“ einfügen.</p>
      <AddressPicker addresses={origins} origin={origin} onChange={setOrigin} title="Admin-Link"/>
      <AccessUrl key={url} url={url} title="Admin-Link"/>
    </>}
    {(active || pending) && <button type="button" className="text-button delete" onClick={revoke} disabled={busy}>
      <ShieldOff size={16}/>{active?'Admin-Zugriff entziehen':'Admin-Link zurückziehen'}
    </button>}
  </div>
}
