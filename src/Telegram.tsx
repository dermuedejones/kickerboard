import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, ChevronRight, Link2, Send, ShieldCheck, UserRound, Users } from 'lucide-react'
import { displayName } from './policy'
import { TelegramQr } from './TelegramQr'
import type { TelegramStatus } from './telegramTypes'
import { Dialog, Select, useApp } from './ui'
import './telegram.css'

type Link = NonNullable<TelegramStatus['links']>[number]
type Action = {action:'enable'|'disable'|'test'} | {action:'pair',kind:Link['kind'],code:string,tournamentId?:string,notify?:boolean}
  | {action:'unlink',id?:string} | {action:'notify',id?:string,notify:boolean}
  | {action:'confirm'|'cancel',id:string,notify?:boolean}
type Bot = ReturnType<typeof useTelegram>
const notifications = (kind:Link['kind']) => kind==='group' ? 'Spielaufrufe und Ergebnisse senden' : 'Benachrichtigen, wenn ich dran bin'

// Telegram settings persist independently from the tournament and the open profile draft.
function useTelegram() {
  const [status,setStatus] = useState<TelegramStatus>()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const request = useRef<AbortController|null>(null)
  useEffect(()=>{
    if (!notice) return
    const timer=window.setTimeout(()=>setNotice(''),4000)
    return ()=>clearTimeout(timer)
  },[notice])
  const run = useCallback(async (action?:Action, success='',expired?:()=>void) => {
    if (request.current && !action) return false
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    if (action) {setBusy(true);setError('');setNotice('')}
    const timeout = window.setTimeout(()=>controller.abort(),30000)
    try {
      const qr=action?.action==='confirm' || action?.action==='cancel'
      const response = await fetch(qr?'/api/telegram/qr':'/api/telegram',{
        cache:'no-store',signal:controller.signal,
        ...(action && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}),
      })
      const data = await response.json()
      if (request.current!==controller) return false
      if (!response.ok) {
        if (response.status===410 && expired) {expired();return false}
        setError(data.error || 'Telegram ist gerade nicht erreichbar.')
        if (response.status===403 && !qr) setStatus(undefined)
        return false
      }
      setStatus(data)
      if (action) setNotice(success)
      return true
    } catch {
      if (request.current===controller) setError('Keine Antwort vom Server. Prüfe die Verbindung und versuche es erneut.')
      return false
    } finally {
      clearTimeout(timeout)
      if (request.current===controller) {setBusy(false); request.current=null}
    }
  },[])
  useEffect(()=>{
    void run()
    const refresh=()=>{if (!document.hidden) void run()}
    document.addEventListener('visibilitychange',refresh)
    return ()=>{
      document.removeEventListener('visibilitychange',refresh)
      request.current?.abort()
      request.current=null
    }
  },[run])
  return {status,busy,run,error,notice}
}

function Feedback({bot}:{bot:Bot}) {
  if (bot.error) return <p className="alert" role="alert">{bot.error}</p>
  if (bot.notice) return <p className="tg-success" role="status"><Check size={16}/>{bot.notice}</p>
  return null
}

function Pair({kind,bot,onConnected}:{kind:Link['kind'],bot:Bot,onConnected?:()=>void}) {
  const {data} = useApp()
  const {busy,run,status} = bot
  const [code,setCode]=useState('')
  const [tournament,setTournament]=useState('')
  const [notify,setNotify]=useState(false)
  const group = kind==='group'
  const admin = kind==='admin'
  const username = status?.username
  const validCode=/^[A-Z0-9]{10}$/.test(code)
  const ready = !busy && validCode && (!group || !!tournament)
  const success=(group ? 'Gruppe verbunden.' : admin ? 'Admin verbunden.' : 'Profil verbunden.')+' Öffne das Bot-Menü mit /start.'
  const option=!admin && <label className="tg-notify"><input type="checkbox" checked={notify} disabled={busy}
    onChange={e=>setNotify(e.target.checked)}/>{notifications(kind)}</label>
  async function connect() {
    if (!ready) return
    const saved=await run({action:'pair',kind,code,...(group && {tournamentId:tournament}),...(!admin && {notify})},success)
    if (saved) onConnected?.()
  }
  async function finish(id:string,confirm:boolean,expired:()=>void) {
    const saved=await run(confirm ? {action:'confirm',id,...(!admin && {notify})} : {action:'cancel',id},confirm?success:'',expired)
    if (saved && confirm) onConnected?.()
    return saved
  }
  return <div className="tg-pair">
    {group && <label>Turnier für die Gruppe
      <Select label="Turnier für die Gruppe" disabled={busy} value={tournament} onChange={setTournament}>
        <option value="">{data.tournaments.length ? 'Turnier auswählen' : 'Noch kein Turnier vorhanden'}</option>
        {data.tournaments.map(t=><option key={t.id} value={t.id}>{t.name}{t.finished?' · beendet':''}</option>)}
      </Select>
    </label>}
    {group && <small>Alle Gruppenmitglieder können die Tabelle, den Spielplan und Ergebnisse dieses Turniers abrufen.</small>}
    {admin && <p className="tg-warning"><ShieldCheck size={17}/>Das verknüpfte Konto kann die Anmeldung und Spielplanung verwalten und Ergebnisse eintragen.</p>}
    <TelegramQr key={tournament} kind={kind} tournamentId={group?tournament:undefined} busy={busy} option={option} finish={finish}>
      {username && <a className="tg-open" href={'https://t.me/'+encodeURIComponent(username)+(group?'?startgroup=true':'')}
        target="_blank" rel="noopener noreferrer"><Send size={15}/>{group ? 'Bot zur Gruppe hinzufügen' : '@'+username+' öffnen'}<ArrowUpRight size={16}/></a>}
      {group ? <p>Schicke als Telegram-Gruppenadmin <code>/verbinden{username && '@'+username}</code> in die Gruppe.</p>
        : <p>Sende <code>/verbinden</code> im privaten Chat mit dem Bot. Nutze nur den Code aus deinem eigenen Chat.</p>}
      <label>Verbindungscode
        <input type="text" aria-label="Verbindungscode" placeholder="10 Zeichen" autoCorrect="off" autoComplete="off"
          spellCheck={false} autoCapitalize="characters" value={code} disabled={busy}
          aria-invalid={!!code && !validCode}
          onChange={e=>setCode(e.target.value.toUpperCase().replace(/[\s-]/g,''))}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void connect()}}}/>
        <small>{code && !validCode ? 'Gib zehn Buchstaben oder Ziffern ein.' : 'Der Code gilt einmalig für fünf Minuten.'}</small>
      </label>
      {option}
      <button className="btn outline" type="button" disabled={!ready} onClick={connect}>
        <Link2 size={17}/>{group ? 'Gruppe verbinden' : admin ? 'Admin verbinden' : 'Profil verbinden'}
      </button>
    </TelegramQr>
    {!group && <small>Die Verbindung endet, wenn du dich abmeldest oder deine Sitzung abläuft.</small>}
  </div>
}

function ConfirmAction({disable=false,bot,id}:{disable?:boolean,bot:Bot,id?:string}) {
  const [confirm,setConfirm]=useState(false)
  const {busy,run}=bot
  if (!confirm) return <button className="text-button delete" type="button" disabled={busy}
    onClick={()=>setConfirm(true)}>{disable?'Bot deaktivieren':'Trennen'}</button>
  return <div className="tg-confirm">
    <p>{disable?'Das deaktiviert den Bot und trennt alle verbundenen Konten und Gruppen.':'Diese Verbindung zu Telegram wirklich trennen?'}</p>
    <div className="tg-row">
      <button className="btn quiet" type="button" disabled={busy} onClick={()=>setConfirm(false)}>Zurück</button>
      <button className="btn danger" type="button" disabled={busy}
        onClick={()=>run(disable?{action:'disable'}:{action:'unlink',id},disable?'Bot deaktiviert.':'Verbindung getrennt.')}>
        {disable?'Endgültig deaktivieren':'Verbindung trennen'}
      </button>
    </div>
  </div>
}

function Connection({link,bot,personal=false}:{link:Omit<Link,'id'>&{id?:string},bot:Bot,personal?:boolean}) {
  const {players,data}=useApp()
  const {kind,name,playerId,tournamentId,id,notify}=link
  const player=playerId && players.get(playerId)
  const label=kind==='group' ? 'Gruppe · '+(data.tournaments.find(t=>t.id===tournamentId)?.name ?? 'Turnier entfernt')
    : kind==='admin' ? 'Admin' : player ? displayName(player) : 'Spielerprofil'
  const Icon=kind==='admin'?ShieldCheck:kind==='group'?Users:UserRound
  return <div className="tg-link" role="group" aria-label={name}>
    <div><Icon size={18}/><div><strong>{name}</strong><small>{label}</small></div></div>
    {kind!=='admin' && <label className="tg-notify">
      <input type="checkbox" checked={notify} disabled={bot.busy} onChange={e=>bot.run({action:'notify',notify:e.target.checked,id},'Benachrichtigungen gespeichert.')}/>
      {personal || kind==='group' ? notifications(kind) : 'Spielaufrufe senden'}
    </label>}
    <ConfirmAction id={id} bot={bot}/>
  </div>
}

function Commands({groupBot}:{groupBot?:string}) {
  return <details className="tg-commands">
    <summary>Bot-Befehle</summary>
    <p>Mit <code>/start</code> öffnest du das Menü mit allen verfügbaren Aktionen.</p>
    <p><strong>Alle Chats</strong><br/><code>/plan</code> · <code>/live</code> · <code>/tabelle</code> · <code>/ergebnisse</code></p>
    {groupBot && <p>In Gruppen hängst du den Bot-Namen an, etwa <code>/plan@{groupBot}</code>.</p>}
    <p><strong>Privater Spielerchat</strong><br/><code>/turniere</code> · <code>/ich</code> · <code>/beitreten</code> · <code>/pause</code> · <code>/weiter</code></p>
    <p>Trage mit <code>/ergebnis 5:3</code> den Spielstand ein und bestätige ihn im Chat.</p>
    {groupBot && <p><strong>Privater Adminchat</strong><br/><code>/anmeldung auf</code> oder <code>/anmeldung zu</code><br/><code>/planung pause</code> oder <code>/planung weiter</code></p>}
  </details>
}

function TelegramEditor({back}:{back:()=>void}) {
  const bot=useTelegram()
  const {status,busy,run}=bot
  const [kind,setKind]=useState<'admin'|'group'>('group')
  const [adding,setAdding]=useState(false)
  const links=status?.links ?? []
  const enabled=!!status?.enabled
  const online=enabled && status?.online
  return <Dialog title="Telegram-Bot">
    <div className="telegram tg-editor">
      {status ? <>
        <div className="tg-header">
          <Send size={21}/><span><strong>{status.username ? '@'+status.username : 'Telegram'}</strong>
          <small>{!status.configured?'Schlüssel fehlt':!enabled?'Deaktiviert':online?'Online':status.error?'Offline':'Verbindung wird hergestellt'}</small></span>
          {status.configured && <button type="button" className="text-button" disabled={busy} onClick={()=>run({action:'test'},'Verbindung geprüft.')}>Verbindung prüfen</button>}
        </div>
        {status.error && <p className="alert" role="alert">{status.error}</p>}
        {!status.configured && <p>Lege den Bot-Schlüssel als <code>BOT_KEY</code> in der Datei <code>.env</code> auf dem Server-PC ab und starte Kickerboard neu.</p>}
        {status.configured && !enabled && <>
          <p>Nutze einen eigenen Bot für diese Installation. Nach der Aktivierung ruft der Server die Bot-Nachrichten direkt bei Telegram ab.</p>
          <button className="btn primary" type="button" disabled={busy}
            onClick={()=>run({action:'enable'},'Bot aktiviert.')}>Bot aktivieren</button>
        </>}
        {(enabled || links.length>0) && <>
          {links.length>0 && <div>
            <h3>Verbindungen ({links.length})</h3>
            {links.map(link=><Connection key={link.id} link={link} bot={bot}/>)}
          </div>}
          {enabled && (links.length===0 || adding ? <div className="tg-add">
            <div className="segmented" role="group" aria-label="Verbindungsart">
              <button type="button" disabled={busy} aria-pressed={kind==='group'} onClick={()=>setKind('group')}><Users size={16}/>Gruppe</button>
              <button type="button" disabled={busy} aria-pressed={kind==='admin'} onClick={()=>setKind('admin')}><ShieldCheck size={16}/>Admin</button>
            </div>
            <Pair key={kind} kind={kind} bot={bot} onConnected={()=>setAdding(false)}/>
            {links.length>0 && <button className="text-button" type="button" disabled={busy} onClick={()=>setAdding(false)}>Abbrechen</button>}
          </div> : <button className="btn outline" type="button" onClick={()=>setAdding(true)}><Link2 size={16}/>Chat verbinden</button>)}
          <Commands groupBot={status.username}/>
          <ConfirmAction disable bot={bot}/>
        </>}
      </> : !bot.error && <p role="status">Telegram wird geprüft …</p>}
      <Feedback bot={bot}/>
      <button type="button" className="btn outline" disabled={busy} onClick={back}>Zurück zu den Einstellungen</button>
    </div>
  </Dialog>
}

export function TelegramButton({back}:{back:()=>void}) {
  const {show}=useApp()
  return <button className="branding-settings tg-settings" type="button" aria-label="Telegram-Bot" aria-haspopup="dialog"
    onClick={()=>show(<TelegramEditor back={back}/>)}>
    <Send size={23}/><span>Telegram-Bot<small>Gruppen, Admins und Spieler</small></span><ChevronRight size={18}/>
  </button>
}

export function TelegramProfile() {
  const bot=useTelegram()
  const [open,setOpen]=useState(false)
  const {status}=bot
  if (!status?.enabled && !status?.personal) return null
  return <details className="telegram tg-profile" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><Send size={17}/>Telegram{status.personal && <small>Verbunden</small>}<ChevronRight size={17}/></summary>
    <div className="tg-body">
      {status.personal ? <>
        <Connection link={{...status.personal,kind:'player'}} bot={bot} personal/>
        <small>Die Verbindung endet, wenn du dich abmeldest oder deine Sitzung abläuft.</small>
      </> :
        open && <Pair kind="player" bot={bot}/>}
      <Feedback bot={bot}/>
      <Commands/>
    </div>
  </details>
}
