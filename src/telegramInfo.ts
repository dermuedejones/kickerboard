import { rankings, scoringFor, scoringName, scoringText } from './elo.ts'
import { displayName, isOpen } from './policy.ts'
import { gameRounds, latestResult, queued, status } from './schedule.ts'
import type { Match, State, Tournament } from './types.ts'

// Telegram auto-detects links and commands even in plain text. Keep a user
// label on one line and do not let it mention someone or masquerade as a URL.
export function telegramName(value:string) {
  return value.normalize('NFKC').replace(/[\p{Cf}\p{Cs}]/gu,'')
    .replace(/[\s\p{Cc}]+/gu,' ').trim()
    .replace(/\S*(?:\w+:\/\/|www\.|[\p{L}\d-]+\.[\p{L}]{2,}\b)\S*/giu,'…')
    .replaceAll('@','＠').replaceAll('/','⁄').slice(0,120).replace(/[\uD800-\uDBFF]$/,'') || '–'
}

function playerName(state:State,id:string) {
  const player=state.players.find(p=>p.id===id)
  return player ? telegramName(displayName(player)) : 'Unbekannt'
}

function pairing(state:State,m:Match,separator:string) {
  const side=(ids:string[])=>ids.map(id=>playerName(state,id)).join(' & ')
  return [side(m.a),separator,side(m.b)].join(' ')
}

export function telegramFixture(state:State,m:Match) {
  return pairing(state,m,'gegen')
}

export function telegramTurn(state:State,t:Tournament,m:Match) {
  return '⚽ Jetzt am Tisch · '+telegramName(t.name)+'\n'+telegramFixture(state,m)
}

export function telegramResult(state:State,t:Tournament,m:Match) {
  return '🏁 Ergebnis · '+telegramName(t.name)+'\n'+pairing(state,m,m.score?.join(':') ?? '–:–')
}

type Live = {matchId:string|null,goals:string[]}
type Command = 'plan'|'live'|'ergebnisse'|'tabelle'|'ich'

export function telegramInfo(command:Command,state:State,t:Tournament,playerId:string|null,live?:Live) {
  const title=telegramName(t.name)
  const matches=gameRounds(t).flatMap(r=>r.matches)
  if (command==='ergebnisse') {
    // Break timestamp ties in reverse schedule order, just like latestResult.
    const recent=matches.filter(m=>m.score).reverse().sort((a,b)=>(b.playedAt ?? 0)-(a.playedAt ?? 0)).slice(0,5)
    return ['🏁 Letzte Ergebnisse · '+title, ...recent.map(m=>pairing(state,m,m.score!.join(':'))),
      ...(!recent.length ? ['Noch keine Ergebnisse.'] : [])].join('\n')
  }

  const plan=t.finished ? [] : queued(t)
  if (command==='live' || command==='plan') {
    const lines=[(command==='live' ? '⚽ Jetzt am Tisch' : '📋 Spielplan')+' · '+title]
    if (t.finished) lines.push('Das Turnier ist beendet.')
    else if (!plan.length) {
      lines.push(matches.some(m=>status(t,m)==='postponed')
        ? 'Derzeit keine spielbare Partie. Es gibt verschobene Spiele.'
        : 'Derzeit ist kein Spiel angesetzt.')
      if (isOpen(t)) lines.push('Die Anmeldung ist offen.')
    }
    if (!t.finished && t.queue?.pausedAt!==undefined) lines.push('Die Spielplanung pausiert.')
    for (const [i,m] of plan.slice(0,command==='live' ? 1 : 3).entries()) {
      const current=i===0 && live?.matchId===m.id
      const score=current ? ['a','b'].map(side=>live.goals.filter(g=>g===side).length).join(':') : 'gegen'
      lines.push((command==='plan' ? (i+1)+'. ' : '')+pairing(state,m,score))
      if (current && live.goals.length===0 && command==='live') lines.push('Noch keine Tore live gezählt.')
      if (current && score.includes('5')) lines.push('Bestätigung des Endstands steht noch aus.')
    }
    if (command==='live' && !plan.length) {
      const last=latestResult(matches)
      if (last?.score) lines.push('Letztes Ergebnis · '+pairing(state,last,last.score.join(':')))
    }
    return lines.join('\n')
  }

  if (command==='ich' && (!playerId || !t.players.includes(playerId))) return 'Du nimmst an diesem Turnier nicht teil.'
  const {method,settings,encounters}=scoringFor(state.settings,t)
  const table=rankings(matches,settings,'all',t.players,method,state.players,encounters)
  if (command==='tabelle') {
    let text=(t.finished ? '🏆 Abschlusstabelle' : '🏆 Live-Tabelle')+' · '+title+'\n'+scoringName(method)+' · Siege / Niederlagen'
    if (!table.length) return text+'\nNoch keine Teilnehmer.'
    for (const [index,row] of table.entries()) {
      const rank=row.played ? row.rank+'.' : '–'
      const line=rank+' '+playerName(state,row.id)+' · '+scoringText(row,method)+' · '+row.wins+'/'+row.losses
      if (text.length+line.length>3600) return text+'\n… '+(table.length-index)+' weitere Plätze in der App.'
      text+='\n'+line
    }
    return text
  }

  const row=table.find(r=>r.id===playerId)!
  const next=plan.findIndex(m=>m.a.includes(row.id) || m.b.includes(row.id))
  const lines=[playerName(state,row.id)+' · '+title,
    (row.played ? 'Platz '+row.rank : 'Noch ohne Platzierung')+' · '+scoringName(method)+' '+scoringText(row,method),
    (method==='encounters' ? 'Begegnungen ' : 'Spiele ')+row.played+' · Siege '+row.wins+' · Niederlagen '+row.losses,
    'Tore '+row.goalsFor+':'+row.goalsAgainst]
  if (t.finished) lines.push('Das Turnier ist beendet.')
  else if (t.paused?.includes(row.id)) lines.push('Du pausierst. Mit /weiter spielst du wieder mit.')
  else if (next<0) lines.push('Du bist noch für kein weiteres Spiel eingeplant.')
  else lines.push((next===0 ? 'Jetzt am Tisch' : 'Dein nächstes Spiel · Position '+(next+1))+'\n'+telegramFixture(state,plan[next]))
  return lines.join('\n')
}
