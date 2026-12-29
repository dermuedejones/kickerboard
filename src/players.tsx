import { useMemo, useRef, useState } from 'react'
import { Camera, ChartNoAxesColumn, Check, ChevronRight, ImagePlus, Pencil, Plus, Search, ShieldCheck, Trash2, Trophy, UserPlus, UserRoundCog } from 'lucide-react'
import { Actions, Avatar, Confirm, Dialog, Empty, games, linkTo, replace, Selector, uid, useApp } from './ui'
import { demoId, realTournaments, today } from './seed'
import { rankings, scoringFor, scoringName, scoringText } from './elo'
import { ScoringFields, eloOnly, validScoring } from './Scoring'
import { ClassicChoice } from './ClassicSetup'
import type { Classic, Player, Tournament, TournamentScoring } from './types'
import { displayName, nameTaken, normalized } from './policy'
import { Access, AdminLink, Approvals, Logout, RedeemAdminLink } from './account'
import { PlayerLink } from './PlayerLink'
import { PlayerStats } from './PlayerStats.tsx'
import { PrintButton } from './PrintButton'
import { MyPermissions, PermissionManager, ProfilePermissions } from './PermissionManager'
import { presetName } from './permissions'
import { TournamentWelcome } from './TournamentWelcome'
import { queueDefaults } from './schedule'
import { Artwork, PlayerExtraGames, QueueFields, Registration, validQueue, minimum } from './planning'
import { DrawEditor } from './rounds'
import { PushPreference } from './notifications'
import { TelegramProfile } from './Telegram'

async function playerPhoto(file: File) {
  const img = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 320
  const ctx = canvas.getContext('2d')!
  const side = Math.min(img.width, img.height)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 320, 320)
  ctx.drawImage(img, (img.width - side)/2, (img.height - side)/2, side, side, 0, 0, 320, 320)
  img.close()
  return canvas.toDataURL('image/jpeg', 0.84)
}

const same = (name:string, other:string) => normalized(name) === normalized(other)

export function PlayerEditor({player,register,backToWelcome}: {player?:Player,register?:Tournament,backToWelcome?:()=>void}) {
  const {data, busy, show, close, save, session, action} = useApp()
  const [nickname,setNickname] = useState(player?.nickname || '')
  const [name, setName] = useState(player?.name || '')
  const [image, setImage] = useState(player?.image || '')
  const [loading, setLoading] = useState(false)
  const [sharing,setSharing] = useState(false)
  const [error, setError] = useState('')

  const used = player && data.tournaments.some(t => t.players.includes(player.id))
  const managing = session.admin && player?.id !== session.playerId
  const input = useRef<HTMLInputElement>(null)
  const entry = {id: player?.id || uid(), name: name.trim(), image, nickname:nickname.trim()}
  const duplicate = nameTaken(data.players,entry)
  return <Dialog title={sharing ? 'Spielerzugang' : register ? 'Für Turnier registrieren' : managing ? (player ? 'Spieler bearbeiten' : 'Spieler anlegen') : 'Mein Profil'}>
    <form onSubmit={e => {
      e.preventDefault()
      if (sharing || duplicate || !entry.name || loading) return
      if (register) {
        action('player/register', {...entry,tournamentId:register.id}, 'Du bist angemeldet', linkTo(register))
      } else if (managing) {
        save({players: player ? data.players.map(p => p.id === player.id ? entry : p) : [...data.players, entry]}, player ? 'Spieler aktualisiert' : 'Spieler angelegt')
      } else if (player) {
        const changes: Record<string, {from:string, to:string}> = {}
        for (const field of ['nickname','image'] as const) {
          const from = player[field] ?? ''
          if (entry[field] !== from) changes[field] = {from, to:entry[field]}
        }
        if (!Object.keys(changes).length) return (backToWelcome ?? close)()
        action('player/profile', {id:player.id,changes}, 'Profil gespeichert').then(saved=>{if (saved) backToWelcome?.()})
      }
    }}>
      <div hidden={sharing}>
        <div className="photo-editor">
          <Avatar player={entry} size={76}/>
          <div>
            <button type="button" className="btn outline" disabled={loading} onClick={() => input.current?.click()}><ImagePlus size={17}/>{image ? 'Foto ändern' : 'Foto hochladen'}</button>
            {image && <button type="button" className="text-button delete" onClick={() => setImage('')}>Foto entfernen</button>}
          </div>
          <input ref={input} hidden type="file" accept="image/*" aria-label="Spielerfoto" onChange={async e => {
            const file = e.target.files?.[0]
            if (!file) return
            e.target.value = ''
            setLoading(true)
            setError('')
            try { setImage(await playerPhoto(file)) }
            catch { setError('Dieses Bild konnte nicht geladen werden. Bitte wähle ein JPEG oder PNG.') }
            finally { setLoading(false) }
          }}/>
        </div>
        {error && <p className="alert">{error}</p>}
        <label className="field">{managing ? 'Name' : 'Benutzername'}<input required readOnly={!managing && !register} value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Vor- und Nachname"/></label>
        <label className="field">Spitzname (optional)<input maxLength={32} placeholder="Name im Spielplan und in der Tabelle" value={nickname} onChange={e=>setNickname(e.target.value)}/></label>
        {register && <p className="hint small">Dein Profil ist für alle sichtbar. Der Zugang wird in diesem Browser gespeichert.</p>}
        {!managing && !register && !backToWelcome && <>
          {player && <div className="profile-shortcuts">
            <button type="button" className="text-button"
              disabled={loading || busy || nickname !== (player.nickname || '') || image !== player.image}
              onClick={() => show(<PlayerStats player={player}/>)}>
              <ChartNoAxesColumn size={17}/>Meine Statistik
            </button>
            <button type="button" className="text-button"
              disabled={loading || busy || nickname !== (player.nickname || '') || image !== player.image}
              onClick={() => show(<TournamentWelcome/>)}>
              <Trophy size={17}/>Willkommensseite
            </button>
          </div>}
          <MyPermissions/>
          {player?.id && player.id===session.playerId && <TelegramProfile/>}
          <PushPreference/>
          <div className="account-actions">
            {!session.canAdmin && <button className="text-button" type="button" onClick={()=>show(<RedeemAdminLink/>)}><ShieldCheck size={16}/>Admin-Link einlösen</button>}
            <Logout/>
          </div>
        </>}
      </div>
      {managing && player && !sharing && <ProfilePermissions player={player}
        disabled={loading || busy || name!==player.name || nickname!==(player.nickname || '') || image!==player.image}/>}
      {managing && player && <PlayerLink player={player} onExpand={setSharing}/>}
      <div hidden={sharing}>
        {managing && player && !session.playerId && <AdminLink player={player}/>}
        {duplicate && <p className="alert">Dieser Name oder Spitzname ist bereits vergeben.</p>}
        {managing && player && (used ? <p className="hint small">Spieler mit Turnierteilnahmen bleiben für die Auswertung gespeichert.</p> :
          <button type="button" className="text-button delete" onClick={() => show(<Confirm title="Spieler löschen?" text={player.name + ' wird aus der Spielerliste entfernt.'} danger label="Spieler löschen" action={() => save({players:data.players.filter(p => p.id !== player.id)},'Spieler gelöscht')}/>)}>
            <Trash2 size={16}/> Spieler löschen
          </button>)}
        <Actions back={backToWelcome} label={backToWelcome ? 'Zurück' : 'Abbrechen'}><button type="submit" className="btn primary" disabled={!name.trim() || duplicate || busy || loading}>{register ? 'Registrieren' : 'Speichern'}</button></Actions>
      </div>
    </form>
  </Dialog>
}

export function Players() {
  const {data, show, session} = useApp()
  const [query, setQuery] = useState('')
  const grants = new Map(session.adminAccess?.map(access=>[access.playerId,access]))
  const permissions = new Map(session.permissionGrants?.map(g=>[g.playerId,presetName(g.permissions)]))
  const {method, encounters} = scoringFor(data.settings)
  const rows = useMemo(() => new Map(rankings(realTournaments(data.tournaments).flatMap(games), data.settings,'all',[],method,data.players,encounters).map(row => [row.id, row])),[data,method,encounters])
  const record = (id:string) => {
    const row = rows.get(id)
    if (method === 'encounters') return (row?.played ?? 0) + (row?.played === 1 ? ' Begegnung' : ' Begegnungen') +
      ' · ' + (row ? scoringText(row,method) : encounters.start.toLocaleString('de-DE')) + ' Pkt.'
    return (row?.played ?? 0)+' Spiele · '+(row?.rating ?? 1000)+' Elo'
  }
  const list = [...data.players].sort((a,b) => a.name.localeCompare(b.name, 'de')).filter(p => (p.name + ' ' + displayName(p)).toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <div className="page-title"><h1>Spieler</h1>{session.admin && <button className="btn primary" onClick={() => show(<PlayerEditor/>)}><UserPlus size={18}/>Spieler anlegen</button>}</div>
    <Approvals/>
    <div className="player-filters">
      <div className="search"><Search size={18}/><input aria-label="Spieler suchen" value={query} onChange={e => setQuery(e.target.value)} placeholder="Spieler suchen"/></div>
      {session.admin && <button className="btn outline rights-open" aria-label="Rechte verwalten" aria-haspopup="dialog"
        onClick={()=>show(<PermissionManager/>)}><UserRoundCog size={17}/><span>Rechte<span> verwalten</span></span></button>}
    </div>
    <div className="player-grid">
      {list.map(p => <div key={p.id} className="panel player-card">
        <button className="player-tile" disabled={!session.admin && !!session.playerId && session.playerId !== p.id} onClick={() => show(session.admin || session.playerId === p.id ? <PlayerEditor player={p}/> : <Access player={p}/>)}>
          <span className="profile"><Avatar player={p} size={52}/>{!p.image && <Camera size={17}/>}</span>
          <span><strong id={'player-name-' + p.id}>{displayName(p)}</strong>{p.nickname && <small>{p.name}</small>}<small>{record(p.id)}</small>
            {grants.has(p.id) && <small className="admin-badge"><ShieldCheck size={13}/>{grants.get(p.id)?.active?'Admin':'Admin-Link offen'}</small>}
            {session.admin && permissions.has(p.id) && <small className="rights-badge">{permissions.get(p.id)}</small>}
          </span>{(session.admin || session.playerId === p.id) && <Pencil size={16}/>}
        </button>
        <div className="player-shortcuts">
          <button type="button" className="player-stat-link" aria-haspopup="dialog" aria-describedby={'player-name-' + p.id}
            onClick={() => show(<PlayerStats player={p}/>)}>
            <ChartNoAxesColumn size={17}/>Statistik
          </button>
          <PrintButton job={{kind:'certificate',playerId:p.id}} label="Zertifikat"/>
        </div>
      </div>)}
    </div>
    {!list.length && <Empty title={query ? 'Kein Treffer' : 'Noch keine Spieler'} text={query ? 'Versuche einen anderen Suchbegriff.' : 'Lege Spieler mit Namen und optionalem Foto an.'}/>}
  </>
}

export function Enrollment({t}: {t?:Tournament}) {
  const {data, save, busy} = useApp()
  const [name, setName] = useState('')
  const [date, setDate] = useState(today)
  const [description,setDescription] = useState('')
  const [image,setImage] = useState('')
  const [loading,setLoading] = useState(false)
  const [registration,setRegistration] = useState(false)
  const [playerExtraGames,setPlayerExtraGames] = useState(false)
  const [queue,setQueue] = useState(queueDefaults)
  const [scoring,setScoring] = useState<TournamentScoring>(()=>({ mode:'elo', elo:eloOnly(data.settings) }))
  const [classic,setClassic] = useState<Classic>()
  const [kind, setKind] = useState<Tournament['kind']>('day')
  const [query, setQuery] = useState('')
  const [extra, setExtra] = useState<Player[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [draw, setDraw] = useState<Tournament | null>(null)
  const all = [...extra, ...data.players]
  const entered = query.trim()
  const duplicate = all.find(p => same(p.name,entered) || same(displayName(p),entered))
  const addPlayer = () => {
    if (!entered || duplicate) return
    const id = uid()
    setExtra([{id, name:entered, image:''}, ...extra])
    setSelected([...selected,id])
    setQuery('')
  }
  const visible = all.filter(p => !t?.players.includes(p.id) && (p.name + ' ' + displayName(p)).toLowerCase().includes(entered.toLowerCase()))
  const fresh = extra.filter(p => selected.includes(p.id))
  if (draw) return <DrawEditor t={draw} newPlayers={fresh} back={() => setDraw(null)}/>
  const wait = !!classic || !!queue.challenge || queue.mode === 'rolling' || selected.length < minimum[queue.format]
  const next = () => {
    if (t) {
      save({...replace(data,{...t,players:[...t.players,...selected]}), players:[...data.players,...fresh]}, 'Spielerliste erweitert')
    } else {
      const cup:Tournament = {id:uid(), name:name.trim(), date, kind, players:selected, rounds:[], finished:false,description,image,registration,
        playerExtraGames:playerExtraGames || undefined,scoring,...(classic?{classic}:{queue})}
      if (wait) save({players:[...data.players,...fresh],tournaments:[cup,...data.tournaments]},'Turnier erstellt',linkTo(cup))
      else setDraw(cup)
    }
  }
  return <Dialog wide={!t} title={t ? 'Spieler hinzufügen' : 'Neues Turnier'} hint={t?.classic ? 'Bis zum Start der Gruppenphase können weitere Spieler teilnehmen.' : t ? 'Neue Spieler stehen ab der nächsten Auslosung zur Verfügung. Die laufende Runde bleibt erhalten.' : undefined}>
    {!t && <>
      <div className="form-grid">
        <label className="field">Turniername<input maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="z. B. Montagsrunde"/></label>
        <label className="field">Datum<input type="date" min="1900-01-01" max="9999-12-31" value={date} onChange={e => setDate(e.target.value)}/></label>
      </div>
      <div className="choices" role="radiogroup" aria-label="Turnierart">
        <Selector selected={kind === 'day'} label="Tagesturnier" onClick={() => setKind('day')}/>
        <Selector selected={kind === 'league'} label="Mehrtägig" onClick={() => setKind('league')}/>
      </div>
      <ClassicChoice value={classic} update={setClassic}/>
      <Registration value={registration} onChange={setRegistration}/>
      <PlayerExtraGames value={playerExtraGames} onChange={setPlayerExtraGames}/>
      {!classic && <details className="fold"><summary><ChevronRight size={16}/>Spielplanung · {queue.king ? 'König des Tisches' : queue.challenge ? 'Herausforderungen' : queue.mode==='rolling' ? 'Warteschlange' : 'Manuelle Runden'}</summary>
        <QueueFields q={queue} update={setQueue}/>
      </details>}
      <details className="fold"><summary><ChevronRight size={16}/>Turnierwertung · {scoringName(scoring.mode)}{!validScoring(scoring) && ' · Eingabe prüfen'}</summary>
        <p className="hint small">Gilt nur für dieses Turnier. Die ewige Rangliste hat eine eigene Wertung.</p>
        <ScoringFields value={scoring} update={setScoring} classic={!!classic} initialElo={data.settings}/>
      </details>
      <details className="fold"><summary><ChevronRight size={16}/>Beschreibung & Turnierbild</summary>
        <Artwork {...{name,description,setDescription,image,setImage,loading,onLoading:setLoading}}/>
      </details>
    </>}
    <div className="field roster-title"><span>Spieler auswählen <b>{selected.length}</b></span>{!t && <small>{classic ? (registration ? 'Optional' : 'Zum Anlegen ab 2') : registration ? 'Ab 2 spielbereit' : 'Mindestens 2'}</small>}</div>
    <form className="inline-form" onSubmit={e => {
      e.preventDefault()
      if (duplicate && !t?.players.includes(duplicate.id)) {
        if (!selected.includes(duplicate.id)) setSelected([...selected,duplicate.id])
        setQuery('')
      } else addPlayer()
    }}>
      <input placeholder="Name eingeben oder suchen" aria-label="Spielername" value={query} onChange={e => setQuery(e.target.value)} maxLength={80}/>
      <button type="submit" className="btn outline" aria-label="Name hinzufügen" disabled={!entered || (duplicate && t?.players.includes(duplicate.id))}><Plus size={18}/> Neu</button>
    </form>
    <div className="people-picker">
      {entered && !duplicate && <button className="text-button" onClick={addPlayer}><UserPlus size={17}/>„{entered}“ anlegen</button>}
      {duplicate && t?.players.includes(duplicate.id) && <p className="hint">Bereits im Turnier.</p>}
      {visible.map(p => <label key={p.id} className="check-person">
        <Avatar player={p} size={32}/><span>{p.name}{p.nickname && ' · ' + p.nickname}</span>
        <input type="checkbox" checked={selected.includes(p.id)} onChange={e => setSelected(e.target.checked ? [...selected,p.id] : selected.filter(id => id !== p.id))}/>
        <span className="checkbox"><Check size={14}/></span>
      </label>)}
      {!entered && !visible.length && <p className="hint">Gib einen Namen ein und klicke auf „Neu“.</p>}
    </div>
    <Actions><button className="btn primary" disabled={busy || loading || (!classic && !validQueue(queue)) || (t ? !selected.length : !validScoring(scoring) || (!registration && selected.length < 2) || !name.trim() || !date || date.length !== 10)} onClick={next}>
      {t ? 'Hinzufügen' : wait ? 'Turnier erstellen' : 'Zur Auslosung'}<ChevronRight size={17}/>
    </button></Actions>
  </Dialog>
}

export function RemoveDemo() {
  const {data, save} = useApp()
  const tournaments = data.tournaments.filter(t => t.id !== demoId)
  const players = data.players.filter(p => !p.id.startsWith('demo-') || tournaments.some(t => t.players.includes(p.id)))
  const target = tournaments.find(t => !t.finished) || tournaments[0]
  return <Confirm title="Beispieldaten entfernen?" text="Der Feierabend-Cup wird samt Ergebnissen, Galerie und Gästebuch gelöscht. Beispielspieler bleiben erhalten, wenn sie in weiteren Turnieren mitspielen." label="Beispieldaten entfernen" danger
    action={() => save({tournaments,players},'Beispieldaten entfernt',target ? linkTo(target) : '#turniere')}/>
}
