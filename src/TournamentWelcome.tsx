import { useState } from 'react'
import { ArrowDown, ArrowRight, Bell, CalendarDays, ChartNoAxesColumn, ChevronDown, Clock3, Coffee, Images, Pencil, Swords, Trophy, Users } from 'lucide-react'
import { ScoreSide } from './ScoreEditor'
import { DeleteGameButton } from './DeleteGame'
import { EncounterHint } from './EncounterHint'
import { displayName, isOpen } from './policy'
import { demoId } from './seed'
import { PlayerEditor } from './players'
import { queued } from './schedule'
import type { Tournament } from './types'
import { Avatar, Dialog, linkTo, prettyDate, useApp } from './ui'
import './tournamentWelcome.css'

const started = (t:Tournament) => !!(t.rounds.length || t.extraGames?.length)

function NextGame({t, playerId}: {t: Tournament, playerId: string}) {
  const queue = queued(t)
  const position = queue.findIndex(m => m.a.includes(playerId) || m.b.includes(playerId))
  const match = queue[position]
  const paused = t.paused?.includes(playerId)
  const onHold = t.queue?.pausedAt !== undefined
  if (!match) {
    const text = paused ? 'Mit „Wieder mitspielen“ kannst du deine Pause im Turnier beenden.'
      : onHold ? 'Die aktuelle Runde ist pausiert.'
      : !started(t) ? (t.classic ? 'Die Gruppen werden noch ausgelost.' : 'Die erste Runde steht noch aus.')
      : 'Für dich steht gerade kein Spiel an.'
    return <div className="welcome-wait">
      {paused ? <Coffee/> : <Clock3/>}
      <div><strong>{paused ? 'Du machst gerade Pause' : 'Du bist dabei!'}</strong><p>{text}</p></div>
    </div>
  }
  const [ours, theirs] = match.a.includes(playerId) ? [match.a, match.b] : [match.b, match.a]
  const when = onHold ? 'Runde pausiert' : position === 0 ? 'Du bist dran!'
    : position === 1 ? '1 Spiel vor dir' : position + ' Spiele vor dir'
  return <section className="welcome-game">
    <div className="welcome-timing">
      <h3><Swords size={18}/>Dein nächstes Spiel</h3>
      <span className={!position && !onHold ? 'welcome-now' : ''}>{when}</span>
      <DeleteGameButton t={t} match={match}/>
    </div>
    <div className="welcome-opponents">
      <ScoreSide ids={ours} opponents={theirs}/>
      <span className="encounter-stack">gegen<EncounterHint match={match} flip={ours===match.b}/></span>
      <ScoreSide ids={theirs} opponents={ours}/>
    </div>
  </section>
}

function OpenTournament({cup}:{cup:Tournament}) {
  const {action,busy} = useApp()
  return <li className="welcome-join" data-id={cup.id}>
    <img alt="" src={cup.image || '/kicker.webp'}/>
    <div>
      <small>{cup.id===demoId ? 'Beispiel' : started(cup) ? 'Läuft gerade' : 'Geplant'} · {cup.players.length} Spieler</small>
      <strong>{cup.name}</strong>
      <time dateTime={cup.date}>{prettyDate(cup.date)}</time>
    </div>
    <button className="btn primary" type="button" disabled={busy}
      aria-label={'Bei '+cup.name+' mitspielen'}
      onClick={()=>action('player/join',{tournamentId:cup.id},'Du nimmst jetzt teil',linkTo(cup))}>
      Mitspielen
    </button>
  </li>
}

function Guide() {
  return <section className="welcome-guide">
    <h3 id="welcome-guide" tabIndex={-1}>So spielst du mit</h3>
    <ul>
      <li><Swords/><span><strong>Spielplan & Ergebnisse</strong>Tippe auf deine Partie und speichere den Endstand. Wer zuerst fünf Tore schießt, gewinnt.</span></li>
      <li><Bell/><span><strong>Du bist dran!</strong>Die App zeigt dir deinen Einsatz an. Unter „⋯ → Benachrichtigungen“ kannst du Push für dein Gerät aktivieren.</span></li>
      <li><Coffee/><span><strong>Pause einlegen</strong>Wähle im Turnier „Pause starten“. Mit „Wieder mitspielen“ bist du zurück.</span></li>
      <li><ChartNoAxesColumn/><span><strong>Ranglisten & Statistik</strong>Tippe in der Tabelle auf deinen Namen. Dort siehst du deine Siegquote, deine letzten Spiele und deine Doppelbilanz.</span></li>
      <li><Images/><span><strong>Galerie & Gästebuch</strong>Teile Fotos vom Turnier, hinterlasse einen Gruß oder feuere andere mit Emojis an.</span></li>
    </ul>
  </section>
}

export function TournamentWelcome({tournamentId}: {tournamentId?: string}) {
  const {session,data,players,close,branding,show,busy} = useApp()
  const [selected,setSelected] = useState(tournamentId)
  const [expanded,setExpanded] = useState(false)
  const player = session.playerId && players.get(session.playerId)
  if (!player) return null
  const active = data.tournaments.filter(t => !t.finished && t.players.includes(player.id))
  const t = active.find(t => t.id===selected) ?? active.find(t=>t.id!==demoId) ?? active[0]
  const available = data.tournaments.filter(cup=>isOpen(cup) && !cup.players.includes(player.id))
    .sort((a,b)=>Number(a.id===demoId)-Number(b.id===demoId) || Number(started(b))-Number(started(a)))
  const edit = ()=>show(<PlayerEditor player={player} backToWelcome={()=>show(<TournamentWelcome tournamentId={t?.id}/>)}/>)
  return <Dialog title={'Willkommen bei '+branding.title+'!'}>
    <div className="tournament-welcome">
      <img className="welcome-logo" src={branding.icon || '/mark.svg'} alt=""/>
      <div className="welcome-profile">
        <Avatar player={player} size={48}/>
        <div>
          <strong>Hallo, {displayName(player)}!</strong>
          <p>Unter „Mein Profil“ kannst du dein Profilbild ändern und einen Spitznamen festlegen.</p>
          <button type="button" className="text-button" disabled={busy} onClick={edit}><Pencil size={14}/>Profil bearbeiten</button>
        </div>
      </div>
      <section className="welcome-open">
        <h3><Trophy size={18}/>Offene Turniere</h3>
        {available.length ? <>
          <p>Hier kannst du direkt mitspielen.</p>
          <ul>{available.slice(0,expanded ? undefined : 3).map(cup=><OpenTournament key={cup.id} cup={cup}/>)}</ul>
          {available.length>3 && <button className="text-button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
            {expanded ? 'Weniger anzeigen' : 'Alle '+available.length+' Turniere anzeigen'}
          </button>}
        </> : <p>{t ? 'Aktuell ist keine weitere Anmeldung offen.' : 'Zurzeit ist keine Anmeldung offen. Schau später in der Turnierliste nach.'}</p>}
      </section>
      {t && <>
        <div className="welcome-banner">
          <img key={t.id} src={t.image || '/kicker.webp'} alt="" onError={e => {
            if (e.currentTarget.getAttribute('src') !== '/kicker.webp') e.currentTarget.src = '/kicker.webp'
          }}/>
          {active.length > 1 ? <label className="welcome-picker">
            <Trophy size={15}/>Deine Turniere · {active.indexOf(t)+1} / {active.length}<ChevronDown size={16}/>
            <select aria-label="Turnier auswählen" value={t.id} onChange={e=>setSelected(e.target.value)}>
              {active.map(cup=><option key={cup.id} value={cup.id}>{cup.name} · {prettyDate(cup.date)}</option>)}
            </select>
          </label> : <span className="welcome-kind"><Trophy size={16}/>Dein Turnier</span>}
          <h3>{t.name}</h3>
          <div className="welcome-facts">
            <time dateTime={t.date}><CalendarDays size={16}/>{prettyDate(t.date)}</time>
            <span><Users size={16}/>{t.players.length} Spieler</span>
          </div>
        </div>
        <div aria-live="polite" aria-atomic="true"><NextGame t={t} playerId={player.id}/></div>
      </>}
      <Guide/>
      <div className="welcome-footer">
        <button type="button" className="text-button" aria-controls="welcome-guide" onClick={()=>{
          const title = document.getElementById('welcome-guide')
          title?.focus({preventScroll:true})
          title?.scrollIntoView({block:'start'})
        }}>So geht’s <ArrowDown size={16}/></button>
        <a className="btn primary" href={t ? linkTo(t) : '#turniere'} onClick={close}>
          {t ? 'Zum Turnier' : 'Alle Turniere'}<ArrowRight size={19}/>
        </a>
      </div>
    </div>
  </Dialog>
}
