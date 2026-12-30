import { isValidElement, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ChartNoAxesColumn, CheckCircle2, Plus, Settings, ShieldCheck, ShieldOff, Trophy, Users, WifiOff } from 'lucide-react'
import { AppearanceProvider } from './appearance'
import { LayoutProvider } from './LayoutPicker'
import { GoalFeed } from './goalFeed'
import { HeaderOptions } from './HeaderOptions'
import { UpdateNoticeContext, useUpdateNotice } from './useUpdateNotice'
import { AccountButton, AdminMode } from './account'
import { forgetAdminKey, rememberAdminLogin } from './AdminQr'
import { TournamentWelcome } from './TournamentWelcome'
import { PlayerStats } from './PlayerStats.tsx'
import { EloToast, useTournamentElo } from './EloMotion'
import { AppContext, Confirm, games, linkTo, useApp } from './ui'
import { Enrollment, Players } from './players'
import { PermissionManager } from './PermissionManager'
import { EnlargedTable, Rankings, SettingsEditor } from './rankings'
import { Dashboard, TournamentBar, TournamentControls, Tournaments } from './tournament'
import { TurnCalls } from './notifications'
import { Dismissible } from './Dismissible'
import { ScoreEditor } from './ScoreEditor'
import { DrawEditor } from './rounds'
import { ReactionProvider } from './ReactionsPanel'
import { realTournaments } from './seed'
import type { Branding, State, ScoreChange, Session, Tournament } from './types'
import './style.css'
import './update.css'
import './delegation.css'
import './appearance.css'
import './matchday.css'
import './layouts.css'
import './mobileTournament.css'

// Use the dock breakpoint. Orientation changes move only the controls,
// leaving the open tab, score editor and camera mounted.
const phone = matchMedia('(max-width: 820px)')
function subscribePhone(notify:()=>void) {
  phone.addEventListener('change', notify)
  return () => phone.removeEventListener('change', notify)
}

async function getSession():Promise<{session:Session,version:number,appVersion?:string,branding:Branding}> {
  const result = await fetch('/api/session',{signal:AbortSignal.timeout(10000)})
  if (!result.ok) throw new Error('Zugriff fehlgeschlagen.')
  return result.json()
}
type LinkConflict = { warning:string, resource:string, body:object, message:string }
type Welcome = { playerId:string, tournamentId?:string }
function SwitchAccess({warning,resource,body,message}:LinkConflict) {
  const {action} = useApp()
  return <Confirm title="Zugang wechseln?" text={warning} label="Zugang wechseln" danger
    action={()=>action(resource,{...body,confirmSwitch:true},message)}/>
}

async function authenticate():Promise<string|LinkConflict|Welcome> {
  const access = /^#(admin|zugang|mitadmin)\/([A-Za-z0-9_-]+)$/.exec(location.hash)
  if (!access) return ''
  history.replaceState(null,'',location.pathname)
  const admin = access[1] === 'admin'
  const invite = access[1] === 'mitadmin'
  const body = admin ? {key:access[2]} : invite ? {token:access[2]} : {token:access[2],welcome:true}
  const resource = 'auth/' + (admin ? 'admin' : invite ? 'redeem-admin' : 'redeem')
  const res = await fetch('/api/'+resource, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)})
  if (invite) return res.ok ? 'Admin-Modus aktiviert. Du bleibst mit deinem Spielerprofil verbunden.' : (await res.json()).error
  const message = admin ? 'Turnierleitung angemeldet' : 'Spielerprofil verbunden'
  if (res.status === 409) return {warning:(await res.json()).error,resource,body,message}
  if (!res.ok) return 'Zugangslink ungültig oder abgelaufen. Bitte fordere einen neuen Link an.'
  if (admin) rememberAdminLogin(access[2])
  return admin ? message : (await res.json()).welcome ?? message
}
let startup:ReturnType<typeof authenticate>|null = authenticate()
type Notice = string | {message:string, tournamentId:string, matchId:string}

async function getData():Promise<State> {
  const res = await fetch('/api/state',{signal:AbortSignal.timeout(30000)})
  if (!res.ok) throw new Error('Daten nicht verfügbar')
  return res.json()
}

const tournamentKey = 'kicker-active-tournament'

// Keep the return destination separate from the page being rendered. A ranking
// filter can refer to a different tournament without changing the selection.
function useTournamentReturn(data:State|null, current:Tournament|undefined, session:Session) {
  const profile = session.playerId ? 'player/'+session.playerId : session.admin ? 'admin' : 'guest'
  const [saved,setSaved] = useState<{profile:string,id:string}|null>(() => {
    try { return JSON.parse(sessionStorage.getItem(tournamentKey) ?? 'null') }
    catch { return null }
  })
  const selected = current ?? (saved?.profile === profile
    ? data?.tournaments.find(t=>t.id === saved.id) : undefined)
  const id = selected?.id
  useEffect(()=>{
    // Wait for the first roster before discarding a deleted or inaccessible cup.
    if (!data || (saved?.profile === profile && saved.id === id) || (!saved && !id)) return
    const next = id ? {profile,id} : null
    setSaved(next)
    try {
      if (next) sessionStorage.setItem(tournamentKey,JSON.stringify(next))
      else sessionStorage.removeItem(tournamentKey)
    } catch { /* The in-memory selection still works with storage disabled. */ }
  },[data,profile,id,saved])
  return selected
}

function App() {
  const narrow = useSyncExternalStore(subscribePhone, () => phone.matches)
  const [data,setData] = useState<State|null>(null)
  const [branding,setBranding] = useState<Branding>(()=>({
    title:document.title,revision:-1,
    icon:document.querySelector('link[rel="icon"][type="image/png"]')?.getAttribute('href') || '',
  }))
  useEffect(()=>{
    if (branding.revision < 0) return
    document.title = branding.title
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
    favicon.type = branding.icon ? 'image/png' : 'image/svg+xml'
    favicon.href = branding.icon || '/mark.svg'
    const suffix = branding.revision ? '?v='+branding.revision : ''
    document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')!.href = '/kickerboard-192.png'+suffix
    document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href = '/manifest.webmanifest'+suffix
  },[branding])
  const [session,setSession] = useState<Session>({admin:false,playerId:null,pending:null,requests:[]})
  const [hash,setHash] = useState(location.hash)
  const [modal,setModal] = useState<ReactNode>(null)
  const [welcome,setWelcome] = useState<Welcome>()
  const [busy,setBusy] = useState(false)
  const [offline,setOffline] = useState(false)
  const [accessNotice,setAccessNotice] = useState('')
  const [error,setError] = useState('')
  const [toast,setToast] = useState<Notice>('')
  const saving = useRef(false)
  const serverVersion = useRef<string | undefined>(undefined)
  function show(node:ReactNode) { setError(''); setModal(node) }
  const close = () => show(null)
  useEffect(()=>{
    // The link can be redeemed before the first roster and cookie arrive.
    if (!data || !welcome) return
    if (session.playerId===welcome.playerId && data.players.some(p=>p.id===welcome.playerId)) {
      show(<TournamentWelcome tournamentId={welcome.tournamentId}/>)
    }
    setWelcome(undefined)
  },[welcome,data,session.playerId])
  useEffect(() => {
    const navigate = () => {
      if (/^#(admin|zugang|mitadmin)\//.test(location.hash)) {location.reload(); return}
      setHash(location.hash)
      close()
      window.scrollTo(0,0)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange',navigate)
  },[])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(''),typeof toast !== 'string' ? 10000 : toast.length > 60 ? 7500 : 3500)
    return () => clearTimeout(id)
  },[toast])
  useEffect(() => {
    // Keep access current even inside forms, but preserve the data the form is editing.
    if (busy) return
    const managingRights = isValidElement(modal) && modal.type === PermissionManager
    const viewing = managingRights || (isValidElement(modal) &&
      (modal.type === EnlargedTable || modal.type === TournamentWelcome || modal.type === PlayerStats))
    const editing = data && modal && !viewing
    let cancelled = false
    let running = false
    async function sync() {
      if (running || document.hidden) return
      running = true
      try {
        if (startup) {
          const login = await startup.catch(() => 'Anmeldung fehlgeschlagen. Bitte öffne den Zugangslink erneut.')
          if (cancelled) return
          startup = null
          if (typeof login === 'string') {
            if (login) setToast(login)
          } else if ('warning' in login) show(<SwitchAccess {...login}/>)
          else setWelcome(login)
        }
        const access = await getSession()
        if (cancelled || saving.current) return
        // Refresh spectators and other devices after a managed restart. Never
        // discard an open editor or interrupt the owner's update progress.
        serverVersion.current ??= access.appVersion
        if (!editing && access.appVersion && access.appVersion !== serverVersion.current) {
          location.reload()
          return
        }
        const next = access.session
        if (!next.admin || next.playerId) forgetAdminKey()
        if (access.branding) setBranding(old=>old.revision === access.branding.revision ? old : access.branding)
        if (((editing || managingRights) && session.admin !== next.admin) ||
            (data && modal && session.playerId !== next.playerId)) close()
        if (next.admin) setAccessNotice('')
        else if (session.admin && next.canAdmin) {
          setAccessNotice('Der Admin-Modus wurde in einem anderen Tab ausgeschaltet. Über „Admin“ oben kannst du ihn wieder einschalten.')
        } else if ((session.admin || session.canAdmin) && !next.canAdmin) {
          setAccessNotice(!session.playerId
            ? 'Deine Admin-Sitzung ist beendet. Öffne den geheimen Admin-Link aus dem Startfenster erneut, um Ergebnisse zu bearbeiten.'
            : next.playerId === session.playerId
              ? 'Dein Admin-Zugriff ist beendet. Dein Spielerprofil bleibt aktiv. Für Admin-Rechte brauchst du einen neuen persönlichen Admin-Link.'
              : 'Dein Spielerzugang mit Admin-Rechten ist beendet. Verbinde dein Profil erneut und fordere einen neuen persönlichen Admin-Link an.')
        }
        if (JSON.stringify(session) !== JSON.stringify(next)) setSession(next)
        if (editing) return
        if (access.version === data?.version) {
          setOffline(false)
          return
        }
        const update = await getData()
        if (!cancelled && !saving.current) {
          setData(update)
          setOffline(false)
        }
      } catch {
        if (!cancelled) setOffline(true)
      } finally { running = false }
    }
    sync()
    const timer = setInterval(sync,2000)
    document.addEventListener('visibilitychange',sync)
    return () => {cancelled = true; clearInterval(timer); document.removeEventListener('visibilitychange',sync)}
  },[data,modal,busy,session])
  const players = useMemo(() => new Map(data?.players.map(p => [p.id,p])), [data])
  function save(change:Partial<State>, message:string, route?:string) {
    return send('state', {...data,...change}, message, route)
  }
  function saveScore(change:ScoreChange) {
    return send('score', change, change.score ? 'Ergebnis gespeichert' :
      {message:'Ergebnis entfernt', tournamentId:change.tournamentId, matchId:change.match.id})
  }
  async function send(resource:string, body:unknown, message:Notice, route?:string) {
    if (saving.current || !data) return false
    setBusy(true)
    saving.current = true
    setError('')
    try {
      const result = await fetch('/api/'+resource,{method:resource === 'score' ? 'PATCH' : resource === 'state' ? 'PUT' : 'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
        signal:AbortSignal.timeout(resource === 'score' ? 15000 : 60000)})
      if (resource==='extra-game' && result.status===403) {
        setData(await getData())
        close()
        setToast((await result.json()).error)
        return false
      }
      if (result.status === 409 && ['state','score','round','extra-game','game/delete','tournament/delete'].includes(resource)) {
        const latest = await getData()
        setData(latest)
        if (resource==='extra-game') {
          setError('Der Spielplan wurde aktualisiert. Prüfe deine Auswahl und bestätige sie erneut.')
          return false
        }
        // The global version also changes when another tournament receives a result.
        // These editors rebuild their payload from the current context on each submit.
        // Keep the draft only if its roster and source tournament are unchanged.
        if (resource==='state' && isValidElement<{t?:Tournament}>(modal) &&
          (modal.type===Enrollment || modal.type===DrawEditor) &&
          JSON.stringify(latest.players)===JSON.stringify(data.players)) {
          const target = modal.props.t
          if (!target || JSON.stringify(latest.tournaments.find(cup=>cup.id===target.id))===JSON.stringify(target)) {
            setError('Andere Daten wurden zwischenzeitlich geändert. Dein Entwurf ist erhalten. Bitte prüfe ihn und speichere erneut.')
            return false
          }
        }
        close()
        if (resource === 'score') setToast((await result.json()).error || 'Ergebnis nicht gespeichert. Prüfe den aktuellen Spielplan.')
        else if (resource === 'game/delete') setToast((await result.json()).error || 'Spiel nicht gelöscht. Bitte prüfe den Spielplan.')
        else if (resource === 'tournament/delete') setToast((await result.json()).error || 'Bitte prüfe die aktuelle Turnierliste.')
        else if (resource === 'round') setToast('Runde nicht geändert. Bitte prüfe die Spielplanung und den aktuellen Stand.')
        else setToast('Änderung auf einem anderen Gerät. Deine Eingabe wurde nicht gespeichert. Bitte erneut eingeben.')
        return false
      }
      const updated = await result.json()
      if (!result.ok) throw new Error(updated.error)
      if (resource === 'branding') setBranding(updated)
      else if (!resource.startsWith('auth/') && resource !== 'network/settings') setData(updated)
      if (!['state','score','extra-game','game/delete','tournament/delete','branding','network/settings'].includes(resource)) {
        const next = (await getSession()).session
        if (!next.admin || next.playerId) forgetAdminKey()
        else if (resource === 'auth/admin') rememberAdminLogin((body as {key:string}).key)
        if (next.admin || resource === 'auth/logout') setAccessNotice('')
        setSession(next)
      }
      setOffline(false)
      close()
      if (resource==='auth/redeem' && updated.welcome) {
        setToast('')
        setWelcome(updated.welcome)
      } else setToast(message)
      if (route) location.hash = route
      return true
    } catch (e) {
      const issue = e instanceof DOMException && e.name==='TimeoutError' ?
        'Der Server hat das Speichern nicht bestätigt. Schließe das Fenster und prüfe den aktuellen Stand, bevor du es erneut versuchst.' :
        e instanceof Error && !(e instanceof TypeError) ? e.message : 'Speichern fehlgeschlagen. Prüfe die Verbindung und versuche es erneut.'
      if (modal) setError(issue)
      else setToast(issue)
      return false
    } finally { saving.current = false; setBusy(false) }
  }
  const [page,id] = hash.slice(1).split('/')
  const active = page === 'spieler' || page === 'ranglisten' ? page : 'turniere'
  const list = realTournaments(data?.tournaments ?? [])
  const t = page === 'turnier' || page === 'dashboard' ? data?.tournaments.find(t => t.id === id) : !page ? list.find(t => !t.finished) || list[0] || data?.tournaments[0] : undefined
  const selected = useTournamentReturn(data,t,session)
  const tournamentHref = active !== 'turniere' && selected ? linkTo(selected) : '#turniere'
  const elo = useTournamentElo(data,t)
  const updates = useUpdateNotice(!!data && session.admin && !session.playerId && page !== 'dashboard')
  if (!data) return <div className="loading"><img src={branding.icon || '/mark.svg'} width="46" alt={branding.title}/>{offline ? 'Keine Verbindung zum Server. Neuer Versuch läuft …' : 'Turniere werden geladen …'}</div>
  const onScreen = page === 'dashboard' && !!t
  const compact = narrow && !!t && !onScreen
  const navigation = <nav aria-label="Hauptnavigation">
    <a href={tournamentHref} aria-current={active === 'turniere' ? 'page' : undefined}><Trophy/>Turniere</a>
    <a href="#spieler" aria-current={active === 'spieler' ? 'page' : undefined}><Users/>Spieler</a>
    <a href="#ranglisten" aria-current={active === 'ranglisten' ? 'page' : undefined}><ChartNoAxesColumn/>Ranglisten</a>
  </nav>
  const notice = typeof toast === 'string' ? toast : toast.message
  // The game can move to a different filter or queue position after removal.
  // Use the latest server copy, never the editor's previous score.
  const cleared = typeof toast !== 'string' && session.admin && t && t.id === toast.tournamentId &&
    games(t).find(m => m.id === toast.matchId && !m.score && (!m.skipped || m.scoreRemoved))
  const adminMenu = compact && session.canAdmin && session.admin
  const updateHint = !session.playerId && updates.notice?.available ? 'Update auf Version ' + updates.notice.latest + ' verfügbar' : undefined
  const management = session.admin && <>
    <button className={adminMenu ? 'manage' : 'icon-btn manage'+(!session.playerId?' owner-mode':'')} onClick={() => show(<SettingsEditor/>)}
      title={updateHint ? 'Einstellungen · ' + updateHint : 'Einstellungen'} aria-label="Einstellungen" aria-description={updateHint}>
      {session.requests.length ? <><ShieldCheck size={21}/><i>{session.requests.length}</i></> : <Settings size={21}/>}
      {adminMenu ? 'Einstellungen' : !session.playerId && <span>Admin</span>}
      {updateHint && <b className="update-dot" aria-hidden="true"/>}
    </button>
    <button className={adminMenu ? undefined : 'btn primary new-cup'} aria-label="Neues Turnier" title="Neues Turnier" onClick={() => show(<Enrollment/>)}><Plus size={19}/><span>Neues Turnier</span></button>
  </>
  return <AppContext.Provider value={{data,players,session,branding,elo,action:send,show,close,save,saveScore,busy,error}}>
    <header className="top" hidden={onScreen}><div className={'wrap bar'+(session.canAdmin?' dual-role':'')+(compact?' tournament-nav':'')}>
      <a className="brand" href="#" title={branding.title}>
        <img alt="" src={branding.icon || '/mark.svg'} width="40" height="40"/><span>{branding.title}</span>
      </a>
      {compact ? <TournamentBar t={t} compact/> : navigation}
      <div className="tools">
        {session.canAdmin && <div className={'admin-controls'+(session.admin?' enabled':'')}>
          <AdminMode/>{!adminMenu && management}
        </div>}
        {session.admin && !session.playerId ? management : <AccountButton tournament={t || undefined} compact={compact}/>}
        <HeaderOptions key={hash} management={adminMenu ? management : undefined}/>
      </div>
      {compact && <div className="tournament-links">{navigation}<TournamentControls t={t} compact/></div>}
    </div></header>
    <GoalFeed t={t}>
    <ReactionProvider scope={onScreen || page==='ranglisten' || page==='spieler' ? null : t ? t.id : ''}>
    <main className={onScreen ? 'tv-main' : session.admin && session.playerId ? 'wrap admin-active' : 'wrap'}>
      {!t && session.playerId && !offline && <TurnCalls playerId={session.playerId}/>}
      {accessNotice && !onScreen && !session.admin && <Dismissible className="access-notice" label="Zugangshinweis schließen"
        role="status" onDismiss={()=>setAccessNotice('')}>
        <ShieldOff size={19}/><span>{accessNotice}</span>
      </Dismissible>}
      {offline && !onScreen && <div role="alert" className="alert"><WifiOff size={17}/>Die Verbindung ist unterbrochen. Die Anzeige wird automatisch aktualisiert.</div>}
      {page === 'spieler' ? <Players/> : page === 'ranglisten' ? <Rankings tournamentId={id}/> : t ? <Dashboard t={t} key={t.id} onScreen={onScreen} offline={offline} compact={compact}/> : <Tournaments compact={narrow}/>}
    </main>
    <UpdateNoticeContext.Provider value={updates}>{modal}</UpdateNoticeContext.Provider>
    </ReactionProvider>
    </GoalFeed>
    {elo && !onScreen && !modal && (!notice || notice==='Ergebnis gespeichert') && !elo.dismissed
      ? <EloToast key={elo.version} elo={elo} saved={!!notice} onDismiss={()=>{elo.dismiss(); setToast('')}}/>
      : notice && <Dismissible key={notice} className="toast" role="status" label="Benachrichtigung schließen" onDismiss={()=>setToast('')}>
      {notice.length < 60 && <CheckCircle2 size={18}/>}<span>{notice}</span>
      {cleared && t && <button className="score-again" onClick={()=>{
        setToast('')
        show(<ScoreEditor t={t} match={cleared}/>)
      }}>Erneut eintragen</button>}
    </Dismissible>}
  </AppContext.Provider>
}

createRoot(document.getElementById('root')!).render(<AppearanceProvider><LayoutProvider><App/></LayoutProvider></AppearanceProvider>)
