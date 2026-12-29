import { useEffect, useState } from 'react'
import { Check, Radio, ShieldCheck, Trash2, Trophy } from 'lucide-react'
import { useGoalControl } from './goalFeed'
import { LiveCounter } from './LiveCounter'
import { DeleteGameButton } from './DeleteGame'
import { PrintButton } from './PrintButton'
import { EncounterStack } from './EncounterHint'
import { scoreLocation } from './gameLocation'
import { canScore } from './scoreAccess'
import { displayName, normalized } from './policy'
import { needsLateEntry, status } from './schedule'
import { Avatar, Confirm, Dialog, modeName, useApp } from './ui'
import type { Match, Player, Tournament } from './types'
import './scoreEditor.css'
import './deleteSecondary.css'

// Keep nicknames intact. Use first names only when the matchup is unambiguous.
function sideNames(ids:string[], opponents:string[], players:Map<string, Player>) {
  const first = (p:Player) => p.nickname?.trim() || p.name.trim().split(/\s+/)[0]
  return ids.map(id => {
    const player = players.get(id)!
    const name = first(player)
    const repeated = [...ids, ...opponents].some(other =>
      other !== id && normalized(first(players.get(other)!)) === normalized(name))
    return repeated ? displayName(player) : name
  })
}

export function ScoreSide({ids, opponents = []}:{ids:string[], opponents?:string[]}) {
  const {players, session} = useApp()
  const names = sideNames(ids, opponents, players)
  return <span className="score-side">
    <span className="score-avatars">
      {ids.map(id => <Avatar key={id} player={players.get(id)!} size={46}/>)}
    </span>
    <span className="score-names">{ids.map((id,i) => <span key={id}>
      {i > 0 && ' & '}<span title={displayName(players.get(id)!)}>{names[i]}</span>
      {id === session.playerId && <span className="score-you"> (du)</span>}
    </span>)}</span>
  </span>
}

function Scoreline({score}:{score:Match['score']}) {
  return <span className="scoreline">
    <span className={score?.[0] === 5 ? 'winner' : ''}>{score?.[0] ?? '–'}</span>
    <span className="separator">:</span>
    <span className={score?.[1] === 5 ? 'winner' : ''}>{score?.[1] ?? '–'}</span>
  </span>
}

export function ScoreEditor({ t, match }: { t:Tournament, match:Match }) {
  const {players, session, saveScore, busy, show} = useApp()
  const [score, setScore] = useState(match.score)
  const feed = useGoalControl(t,match)
  const [counting,setCounting] = useState(false)
  const started = !!feed.board?.goals.length
  const live = feed.first && (counting || started)
  useEffect(()=>{
    if (started) {setCounting(true);setScore(null)}
  },[started])
  if (!session.admin && !canScore(t,match,session)) return <Dialog title="Ergebniseingabe">
    <p className="hint">Du kannst für diese Partie kein Ergebnis mehr eintragen.</p>
  </Dialog>
  const {round,label} = scoreLocation(t,match)
  const hint = label+' · '+modeName(match)
  const earlier = t.classic && round && round !== t.rounds.at(-1)
  const priorPhase = !match.extra && earlier
  const lateEntry = needsLateEntry(t,match)
  const context = { tournamentId:t.id, match, roundEnded:!!round?.ended, tournamentFinished:t.finished, lateEntry }
  const sides = [match.a, match.b]
  const adminAction = session.canAdmin && session.admin &&
    (match.score || match.skipped || lateEntry || !sides.some(ids => ids.includes(session.playerId!)))

  function remove() {
    const paused = sides.flat().some(id => t.paused?.includes(id))
    const historical = round?.ended || t.finished || paused
    const keepInHistory = match.extra ? historical || earlier :
      !t.classic && (historical || t.queue?.king || t.queue?.challenge || round?.king || round?.challenge)
    const text = !match.extra && t.classic && t.finished ?
      'Ohne Finalergebnis gibt es keinen Turniersieger. Das Turnier wird wieder geöffnet. Du kannst das Finale anschließend erneut werten.' :
      keepInHistory ?
      'Die Partie bleibt im Verlauf und kommt nicht in die Warteschlange. Du kannst das Ergebnis unter „Alle Spiele“ erneut eintragen.' :
      'Die Partie bleibt im Spielplan und kann erneut gewertet werden.'
    show(<Confirm title="Ergebnis entfernen?"
      text={text} label="Entfernen" danger action={() => saveScore({...context,score:null})}/>)
  }

  return <Dialog title={match.score ? 'Ergebnis bearbeiten' : lateEntry ? 'Ergebnis nachtragen' : 'Ergebnis eintragen'}>
    <div className={session.admin && match.score ? 'score-game-meta printable-score' : 'score-game-meta'}>
      <p className="hint dialog-hint">{hint}</p>
      {match.score && score?.[0]===match.score[0] && score[1]===match.score[1] &&
        <PrintButton job={{kind:'match',t,match}} compact className="print-match"/>}
      {!match.score && !started && !feed.writing && !feed.stale && <DeleteGameButton t={t} match={match}/>}
    </div>
    <div className={'score-editor' + (adminAction ? ' admin-score' : '')}>
      {feed.first && <div className="segmented score-tabs" role="group" aria-label="Ergebniseingabe">
        <button type="button" aria-pressed={!live} disabled={started || feed.writing || busy}
          title={started?'Nimm erst die gezählten Tore zurück.':undefined} onClick={()=>setCounting(false)}>Endstand</button>
        <button type="button" aria-pressed={live} disabled={busy} onClick={()=>setCounting(true)}><Radio size={16}/> Live zählen</button>
      </div>}
      {live ? <LiveCounter feed={feed} change={context}
        team={side=><ScoreSide ids={match[side]} opponents={match[side==='a'?'b':'a']}/>}/> : <>
      {priorPhase && <p className="hint round-warning">Spätere Paarungen hängen von diesem Ergebnis ab. Du kannst den Spielstand ändern, wenn die Paarungen gleich bleiben. Entfernen ist nur in der letzten gestarteten Phase möglich.</p>}
      {lateEntry && <p className="hint round-warning">Diese Partie wurde {status(t,match)==='cancelled' ? 'abgesagt' : status(t,match)==='skipped' ? 'übersprungen' : 'verschoben'}. Trage nur ein Ergebnis ein, wenn sie tatsächlich gespielt wurde. Es zählt sofort für die Ranglisten.</p>}
      {t.finished && <p className="hint small">Das Turnier ist beendet. Eine Korrektur aktualisiert die Abschlusswertung.</p>}
      <div className="score-preview">
        <ScoreSide ids={match.a} opponents={match.b}/>
        <EncounterStack match={match}>
          <output aria-live="polite" aria-atomic="true" aria-label="Ergebnis"><Scoreline score={score}/></output>
        </EncounterStack>
        <ScoreSide ids={match.b} opponents={match.a}/>
      </div>
      {sides.map((ids,i) => <fieldset key={i} disabled={busy}>
        <legend><Trophy size={16}/>{sideNames(ids, sides[1-i], players).join(' & ')} {ids.length === 1 ? 'gewinnt' : 'gewinnen'}</legend>
        <div className="score-choices">
          {[0,1,2,3,4].map(goals => {
            const result:[number,number] = i === 0 ? [5,goals] : [goals,5]
            return <button key={goals} type="button" aria-label={result.join(':')}
              aria-pressed={score?.[i] === 5 && score[1-i] === goals} onClick={() => setScore(result)}>
              <Scoreline score={result}/>
            </button>
          })}
        </div>
      </fieldset>)}
      {!session.admin && <p className="hint small">{session.canAdmin
        ? 'Der Admin-Modus ist aus. Schalte ihn oben über „Admin“ ein, um gespeicherte Ergebnisse zu ändern.'
        : 'Du kannst das Ergebnis einmal eintragen. Danach kann nur die Turnierleitung es ändern oder entfernen.'}</p>}
      {session.admin && match.score && !priorPhase && <button className="text-button delete" type="button" disabled={busy} onClick={remove}>
        <Trash2 size={16}/>Ergebnis entfernen
      </button>}
      <div className="score-submit">
        <button type="button" className="btn primary" disabled={busy || !score} onClick={() => score && saveScore({...context,score})}>
          {adminAction ? <ShieldCheck size={19}/> : <Check size={19}/>}{score ? score.join(':') + ' speichern' : 'Speichern'}
        </button>
      </div>
      </>}
    </div>
  </Dialog>
}
