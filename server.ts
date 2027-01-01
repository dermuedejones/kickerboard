import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createAuth } from './src/auth.ts'
import { createGallery } from './src/gallery.ts'
import { createLiveGoals, LiveGoalError } from './src/liveGoals.ts'
import { createReactions } from './src/reactions.ts'
import { createTournamentStats } from './src/tournamentStats.ts'
import { validEncounterSettings } from './src/encounters.ts'
import { createPush } from './src/push.ts'
import { localHttps } from './src/localHttps.ts'
import { createNetworkSettings, NetworkError } from './src/networkStore.ts'
import { createShareAddresses } from './src/shareAddresses.ts'
import { httpHost, webOrigin } from './src/networkUrls.ts'
import { createCamera, localSource } from './src/camera.ts'
import { directLocalRequest } from './src/networkAccess.ts'
import { controlRound, needsLateEntry, queued, reconcile, remainingTime, roundDate } from './src/schedule.ts'
import { ArtError, generateArt } from './src/art.ts'
import { BrandingError, createBranding } from './src/branding.ts'
import { current as appVersion, getUpdate, UpdateError } from './src/updates.ts'
import { createUpdateCheck } from './src/updateCheck.ts'
import { createTelegram } from './src/telegramBot.ts'
import { TelegramRequestError } from './src/telegramStore.ts'
import type { TelegramAction } from './src/telegramCommands.ts'
import { managedUpdate, type ManagedUpdate, type UpdateState } from './src/managedUpdate.ts'
import { canDeleteGame, canInsertGame, isOpen, nameTaken } from './src/policy.ts'
import { canAssist } from './src/permissions.ts'
import { canRecord } from './src/scoreAccess.ts'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import http, { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { dirname, extname, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual, parseEnv } from 'node:util'
import { validateRound } from './src/draw.ts'
import { classicWinner, nextFixtures } from './src/classic.ts'
import { seed } from './src/seed.ts'
import type { Match, ScoreChange, Settings, State, Session, Tournament } from './src/types.ts'

class RequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function check(valid: unknown, detail = 'Ungültige Daten.'): asserts valid {
  if (!valid) throw new RequestError(400, detail)
}

function integer(n: number, min: number, max: number) {
  return Number.isSafeInteger(n) && n >= min && n <= max
}

function validDate(value: string) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
}

function addId(ids: Set<string>, id: string) {
  check(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id) && !ids.has(id),
    'Ungültige oder doppelte ID.')
  ids.add(id)
}

function validateScore(score: Match['score']) {
  if (score === null) return
  check(Array.isArray(score) && score.length === 2
    && score.every(n => integer(n, 0, 5)) && score.includes(5) && score[0] !== score[1],
    'Eine Seite muss 5 Tore haben, die andere 0 bis 4.')
}

function changeScore(state: State, change: ScoreChange, session: Session) {
  check(change && typeof change.tournamentId === 'string' && typeof change.match?.id === 'string')
  const { tournamentId, match, score, roundEnded, tournamentFinished, lateEntry } = change
  validateScore(score)
  check([roundEnded,tournamentFinished,lateEntry].every(v => v === undefined || typeof v === 'boolean'), 'Ungültiger Spielstatus.')
  const tournament = state.tournaments.find(t => t.id === tournamentId)
  if (!tournament || tournament.finished !== (tournamentFinished ?? false)) {
    throw new RequestError(409, 'Der Turnierstatus hat sich geändert. Bitte prüfe den aktuellen Spielplan.')
  }
  const extra = tournament.extraGames?.find(m => m.id===match.id)
  const round = extra ? tournament.rounds.find(r=>r.id===extra.roundId)
    : tournament.rounds.find(r => r.matches.some(m => m.id === match.id))
  const priorPhase = tournament.classic && round && round !== tournament.rounds.at(-1)
  if (!extra && priorPhase && (!session.admin || !score)) {
    throw new RequestError(409, 'Eine spätere Phase benötigt dieses Ergebnis. Es kann nur korrigiert werden.')
  }
  const actual = extra ?? round?.matches.find(m => m.id === match.id)
  if (!actual || !isDeepStrictEqual(actual.a, match.a) || !isDeepStrictEqual(actual.b, match.b)
      || !!actual.skipped !== !!match.skipped || actual.cancelled !== match.cancelled || actual.scoreRemoved !== match.scoreRemoved
      || !isDeepStrictEqual(actual.score, match.score)) {
    throw new RequestError(409, 'Die Partie wurde inzwischen geändert. Bitte prüfe den aktuellen Stand.')
  }
  if (!session.admin && (tournament.finished || actual.skipped || lateEntry || actual.score || !score
      || !canRecord(tournament,session,actual.a,actual.b))) {
    throw new RequestError(403, 'Du darfst für diese Partie kein Ergebnis speichern.')
  }
  // Old versions saved cleared results as cancellations. Only a fresh,
  // explicit admin action may score a game that was already inactive.
  if (lateEntry) {
    if (!score || !needsLateEntry(tournament,actual) || roundEnded !== !!round?.ended)
      throw new RequestError(409, 'Der Spielstatus hat sich geändert. Bitte öffne die Partie erneut.')
  } else if (actual.cancelled) {
    throw new RequestError(409, 'Die Runde ist beendet. Die Partie wurde abgesagt.')
  } else {
    check(!needsLateEntry(tournament,actual), 'Dieses Spiel ist pausiert oder übersprungen.')
  }
  if (!score) {
    check(actual.score, 'Die Partie hat kein Ergebnis.')
    if ((roundEnded ?? false) !== !!round?.ended) {
      throw new RequestError(409, round?.ended
        ? 'Die Runde ist jetzt beendet. Das Ergebnis bleibt erhalten. Öffne die Partie erneut, um das Entfernen zu bestätigen.'
        : 'Die Runde ist wieder offen. Das Ergebnis bleibt erhalten. Öffne die Partie erneut, um das Entfernen zu bestätigen.')
    }
    // Keep historical games out of draws, player calls and pause handling.
    // A classic tournament needs a winner to stay finished.
    const paused = [...actual.a,...actual.b].some(id => tournament.paused?.includes(id))
    const historical = round?.ended || tournament.finished || paused
    if (extra ? historical || priorPhase : !tournament.classic && (historical ||
        tournament.queue?.king || tournament.queue?.challenge || round?.king || round?.challenge)) {
      actual.skipped = true
      actual.scoreRemoved = true
    } else {
      delete actual.playedAt
      if (tournament.classic && !extra) tournament.finished = false
    }
  } else if (!actual.score) {
    if (!actual.scoreRemoved && !actual.skipped) actual.playedAt = Date.now()
    delete actual.skipped
    delete actual.cancelled
    delete actual.scoreRemoved
  }
  actual.score = score
}

function applyPlayerAction(path: string, state: State, session: Session, body: Record<string,unknown>) {
  check(body && typeof body === 'object')
  const t = state.tournaments.find(t => t.id === body.tournamentId)
  if (path === '/api/player/resume') {
    if (!t || t.finished) throw new RequestError(403, 'Turnier nicht aktiv.')
    if (!canAssist(session,t,'resumePlayers')) throw new RequestError(403, 'Du darfst hier keine Spieler aktivieren.')
    const id = body.playerId
    check(typeof id === 'string' && t.players.includes(id), 'Bitte einen Teilnehmer dieses Turniers wählen.')
    t.paused = (t.paused ?? []).filter(p=>p!==id)
    return null
  }
  if (path === '/api/player/challenge') {
    if (!t || !t.queue?.challenge || t.finished) throw new RequestError(409,'Herausforderungen sind hier nicht mehr aktiv.')
    const from = session.playerId
    const offer = t.invitation
    const available = (id:string) => t.players.includes(id) && !t.paused?.includes(id)
    if (body.command==='invite') {
      if (!from || !available(from)) throw new RequestError(403,'Nur aktive Teilnehmer können andere herausfordern.')
      if (offer || t.rounds.some(r=>r.matches.some(m=>!m.skipped && !m.score))) {
        throw new RequestError(409,'Es läuft bereits eine Herausforderung.')
      }
      check(typeof body.to==='string' && from!==body.to && available(body.to),'Bitte einen anderen aktiven Spieler wählen.')
      t.invitation = {id:randomUUID(),from,to:body.to}
    } else {
      if (!offer || offer.id!==body.id) throw new RequestError(409,'Diese Einladung ist nicht mehr aktuell.')
      if (body.command==='accept') {
        if (from!==offer.to || !available(offer.from) || !available(offer.to))
          throw new RequestError(403,'Nur der eingeladene Spieler kann annehmen.')
        t.rounds.push({id:randomUUID(),date:roundDate(t,Date.now()),challenge:true,format:'single',
          matches:[{id:randomUUID(),a:[offer.from],b:[offer.to],score:null}]})
      } else {
        check(body.command==='cancel')
        if (!session.admin && from!==offer.from && from!==offer.to)
          throw new RequestError(403,'Du kannst diese Einladung nicht zurückziehen.')
      }
      delete t.invitation
    }
    return null
  }
  let player = state.players.find(p => p.id === session.playerId)
  if (path === '/api/player/register') {
    if (session.admin || player || session.pending || !t || !isOpen(t)) throw new RequestError(403, 'Anmeldung nicht möglich.')
    check(typeof body.name === 'string' && body.name.trim(), 'Bitte gib einen Benutzernamen ein.')
    player = {id:randomUUID(),name:body.name.trim(),image:''}
    state.players.push(player)
    t.players.push(player.id)
  }
  if (!player) throw new RequestError(403, 'Bitte melde dich mit deinem Spielerprofil an.')
  if (path === '/api/player/register' || path === '/api/player/profile') {
    const profile = path === '/api/player/profile'
    if (profile && body.id !== undefined && body.id !== player.id) {
      throw new RequestError(409, 'Das aktive Spielerprofil hat sich geändert. Bitte öffne dein Profil erneut.')
    }
    if (profile && body.changes !== undefined) {
      // Only compare the fields the player edited. Another device may have
      // updated the photo while the player was choosing a nickname, or vice versa.
      const changes = body.changes as Record<string, {from:unknown, to:unknown}>
      check(body.id === player.id && changes && typeof changes === 'object' && Object.keys(changes).length)
      for (const [field, change] of Object.entries(changes)) {
        check(field === 'nickname' || field === 'image')
        check(change && typeof change.from === 'string' && typeof change.to === 'string')
        const next = field === 'nickname' ? change.to.trim() : change.to
        const current = player[field] ?? ''
        if (current !== change.from && current !== next) {
          const label = field === 'nickname' ? 'Der Spitzname' : 'Das Spielerfoto'
          throw new RequestError(409, label + ' wurde inzwischen geändert. Bitte öffne dein Profil erneut und prüfe den aktuellen Stand.')
        }
        player[field] = next
      }
    } else {
      // Registration and older clients send the complete profile.
      check(typeof body.nickname === 'string' && typeof body.image === 'string')
      player.nickname = body.nickname.trim()
      player.image = body.image
    }
    check(!nameTaken(state.players,player),'Dieser Benutzername oder Spitzname ist bereits vergeben.')
    return path === '/api/player/register' ? player.id : null
  }
  if (!t || t.finished) throw new RequestError(403, 'Turnier nicht aktiv.')
  if (path === '/api/player/join') {
    if (!isOpen(t)) throw new RequestError(403, 'Anmeldung geschlossen.')
    check(!t.players.includes(player.id), 'Du nimmst schon teil.')
    t.players.push(player.id)
  } else if (path === '/api/player/pause') {
    check(t.players.includes(player.id) && typeof body.pause === 'boolean')
    t.paused = (t.paused || []).filter(id => id !== player!.id)
    if (body.pause) t.paused.push(player.id)
  } else throw new RequestError(404,'Unbekannte Aktion.')
  return null
}

// A backup can contain several stages. Rebuild each stage using only its
// completed predecessors, after bounding the round-robin draw and its roster.
function validateClassic(t: Tournament) {
  const c = t.classic!
  check(c && t.queue === undefined && ['single', 'double', 'mixed'].includes(c.format)
    && integer(c.groupCount, 1, 16) && integer(c.qualifiers, 1, 8)
    && integer(c.groupCount * c.qualifiers, 2, 64), 'Ungültige Einstellungen für das klassische Turnier.')
  const { groups } = c
  if (groups === undefined) {
    check(!t.rounds.length, 'Vor dem Start der Gruppenphase darf es keine Spiele geben.')
    return
  }
  check(t.registration === false && Array.isArray(groups) && groups.length === c.groupCount && t.rounds.length,
    'Die Gruppenphase braucht feste Gruppen, einen Spielplan und eine geschlossene Anmeldung.')
  const unassigned = new Set(t.players)
  let games = 0
  for (const group of groups) {
    check(Array.isArray(group) && group.length >= Math.max(2, c.qualifiers), 'Eine Gruppe ist zu klein.')
    games += group.length * (group.length - 1) / 2
    check(games <= 4096, 'Die Gruppenphase darf höchstens 4096 Spiele enthalten.')
    for (const team of group) {
      check(Array.isArray(team) && integer(team.length, 1, 2)
        && (c.format === 'mixed' || team.length === (c.format === 'single' ? 1 : 2)),
      'Die Teamgröße passt nicht zum Turnierformat.')
      for (const id of team) check(unassigned.delete(id), 'Unbekannter oder doppelt eingeteilter Spieler.')
    }
  }
  check(!unassigned.size, 'Alle Turnierspieler müssen einer Gruppe zugeordnet sein.')
  const sizes = groups.map(group => group.length)
  check(Math.max(...sizes) - Math.min(...sizes) <= 1, 'Die Gruppengrößen dürfen sich höchstens um eins unterscheiden.')
  const omitted = t.rounds[0].omittedGroupGames ?? []
  check(omitted.length<=games && omitted.every((n,i)=>integer(n,0,games-1) && (i===0 || n>omitted[i-1])),
    'Ungültige Liste entfallener Gruppenspiele.')
  const excluded = new Set(omitted)
  check(t.rounds[0].matches.length + omitted.length === games, 'Die Anzahl der Gruppenspiele stimmt nicht.')
  for (const [index, round] of t.rounds.entries()) {
    check(!round.rolling && !round.ended && !!round.sequential === (index === 0)
      && !round.matches.some(m => m.skipped), 'Turnierphasen dürfen nicht abgebrochen oder übersprungen werden.')
    const fixtures = nextFixtures({ ...t, finished: false, rounds: t.rounds.slice(0, index) })
    const expected = index===0 ? fixtures.filter((_,i)=>!excluded.has(i)) : fixtures
    check(round.matches.length === expected.length && round.matches.every((m, i) =>
      isDeepStrictEqual(m.a, expected[i].a) && isDeepStrictEqual(m.b, expected[i].b)),
    'Die Paarungen stimmen nicht mit dem Turnierverlauf überein. Eine Korrektur darf spätere Paarungen nicht verändern.')
  }
  check(!t.finished || classicWinner(t), 'Vor dem Turnierende muss das Finale entschieden sein.')
}

function validateElo(settings: Settings) {
  check(settings && integer(settings.k, 1, 100)
    && [100, 500, 1000, 2000].includes(settings.iterations)
    && [settings.single, settings.mixed, settings.double].every(n => integer(n, 1, 300)),
  'Ungültige Elo-Einstellungen.')
}

// Until the first global edit, legacy tournaments use the original shared Elo
// settings. Keep those values, even when an older client omits the local field.
function preserveScoring(previous: State, next: State) {
  const missing = next.tournaments.filter(t => t.scoring === undefined)
  if (!missing.length) return
  const previousById = new Map(previous.tournaments.map(t => [t.id, t]))
  const changed = !isDeepStrictEqual(previous.settings, next.settings)
  for (const t of missing) {
    const old = previousById.get(t.id)
    if (old?.scoring) t.scoring = old.scoring
    else if (old && changed) {
      const {k,iterations,single,mixed,double} = previous.settings
      t.scoring = { mode: 'elo', elo: {k,iterations,single,mixed,double} }
    }
  }
}

function validateState(state: State) {
  check(state && integer(state.version, 0, Number.MAX_SAFE_INTEGER - 1))
  const { players, tournaments, settings } = state
  check(Array.isArray(players) && Array.isArray(tournaments))
  validateElo(settings)
  check(settings.rankingMethod === undefined || settings.rankingMethod === 'elo' || settings.rankingMethod === 'encounters',
    'Ungültige Gesamtwertung.')
  check(settings.encounters === undefined || validEncounterSettings(settings.encounters),
    'Ungültige Einstellungen für die globalen Begegnungspunkte.')

  const playerIds = new Set<string>()
  const tournamentIds = new Set<string>()
  const roundIds = new Set<string>()
  const matchIds = new Set<string>()
  for (const p of players) {
    addId(playerIds, p?.id)
    check(typeof p.name === 'string' && p.name.trim() && p.name.length <= 80,
      'Ungültiger Spielername.')
    check(p.nickname === undefined || (typeof p.nickname === 'string' && p.nickname.length <= 32), 'Ungültiger Spitzname.')
    check(typeof p.image === 'string' && p.image.length <= 250_000 && (p.image === ''
      || /^\/images\/[a-zA-Z0-9_-]+\.jpg$/.test(p.image)
      || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(p.image)),
    'Bitte ein gültiges Spielerbild auswählen.')
  }
  for (const t of tournaments) {
    addId(tournamentIds, t?.id)
    if (t.scoring !== undefined) {
      check(t.scoring && ['elo','points','winRate','goalDifference','encounters'].includes(t.scoring.mode), 'Ungültige Turnierwertung.')
      validateElo(t.scoring.elo)
      check(t.scoring.encounters === undefined || validEncounterSettings(t.scoring.encounters),
        'Ungültige Einstellungen für die Begegnungspunkte im Turnier.')
    }
    check(typeof t.name === 'string' && t.name.trim() && t.name.length <= 120
      && validDate(t.date) && ['day', 'league'].includes(t.kind)
      && typeof t.finished === 'boolean' && Array.isArray(t.rounds), 'Ungültige Turnierdaten.')
    check(Array.isArray(t.players) && (!t.rounds.length || t.players.length >= 2)
      && t.players.length === new Set(t.players).size && t.players.every(id => playerIds.has(id)),
    'Ein Turnier braucht mindestens zwei verschiedene Spieler aus der Spielerliste.')
    check(t.description === undefined || (typeof t.description === 'string' && t.description.length <= 600))
    check(t.registration === undefined || typeof t.registration === 'boolean')
    check(t.playerExtraGames === undefined || typeof t.playerExtraGames === 'boolean',
      'Ungültige Freigabe für Zusatzspiele.')
    check(t.resumeAfter === undefined || (typeof t.resumeAfter === 'string' && /^[\w-]{1,100}$/.test(t.resumeAfter)))
    if (t.classic !== undefined) check(t.rounds.length <= 7, 'Zu viele Turnierphasen.')
    check(t.image === undefined || (typeof t.image === 'string' && t.image.length <= 900000 && (t.image === '' || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(t.image))), 'Ungültiges Turnierbild.')
    check(t.paused === undefined || (Array.isArray(t.paused) && t.paused.every(id => t.players.includes(id))))
    const q = t.queue
    if (t.invitation !== undefined) {
      const offer = t.invitation
      check(offer && typeof offer.id==='string' && /^[\w-]{1,100}$/.test(offer.id) &&
        typeof offer.from==='string' && typeof offer.to==='string' && offer.from!==offer.to,'Ungültige Einladung.')
      if (t.finished || !q?.challenge || [offer.from,offer.to].some(id=>!t.players.includes(id)||t.paused?.includes(id))) delete t.invitation
    }
    if (q !== undefined) {
      check(q && ['manual','rolling'].includes(q.mode) && ['balanced','throughput'].includes(q.strategy) &&
        ['postpone','skip'].includes(q.pause) && ['auto','mixed','double','single'].includes(q.format) &&
        integer(q.window,1,50) && integer(q.limit,0,100000) && integer(q.minutes,0,525600) &&
        typeof q.running === 'boolean' && (q.startedAt === null || integer(q.startedAt,0,8.64e15)), 'Ungültige Spielplanung.')
      const last = t.rounds.at(-1)
      check(q.king===undefined || typeof q.king==='boolean')
      check(q.challenge===undefined || typeof q.challenge==='boolean')
      check(!q.king || q.mode==='rolling' && q.window===1 && (q.format==='single' || q.format==='double'),
        'König des Tisches braucht genau eine offene Partie im Einzel oder Doppel.')
      check(!q.challenge || q.mode==='manual' && q.format==='single' && !q.running && !q.roundId,
        'Herausforderungen werden als Einzel gespielt.')
      if (q.king || q.challenge) {
        check(!q.roundId || !!last?.king===!!q.king,'Beende zuerst die laufende Runde.')
        let open = t.invitation ? 1 : 0
        for (const r of t.rounds) {
          check(Array.isArray(r?.matches))
          for (const m of r.matches) if (!m?.skipped && !m?.score) {
            check((q.king ? r.king : r.challenge) && ++open<=1,'Beende zuerst die offenen Spiele.')
          }
        }
      }
      check(q.roundId === undefined || (typeof q.roundId === 'string' && last?.id === q.roundId
        && last.rolling && !last.ended && q.startedAt !== null && (q.running || q.pausedAt !== undefined)), 'Ungültige laufende Runde.')
      check(q.pausedAt === undefined || (q.roundId && !q.running && integer(q.pausedAt,0,8.64e15)))
      check(q.pausedMs === undefined || (q.roundId && integer(q.pausedMs,0,8.64e15)))
    }
    check(t.extraGames === undefined || Array.isArray(t.extraGames), 'Ungültige Zusatzspiele.')
    check(!t.finished || t.rounds.length || t.extraGames?.length, 'Das Turnier hat noch keine Runde.')
    function validateMatch(match:Match) {
      addId(matchIds, match?.id)
      const { a, b, score } = match
      check(Array.isArray(a) && Array.isArray(b))
      validateScore(score)
      check(match.skipped === undefined || (typeof match.skipped === 'boolean' && !(match.skipped && score)))
      check(match.cancelled === undefined || (match.cancelled === true && match.skipped === true))
      check(match.scoreRemoved === undefined || (match.scoreRemoved === true && match.skipped === true && !match.cancelled))
      check(match.playedAt === undefined || integer(match.playedAt,0,8.64e15))
    }
    if (t.extraGames?.length) {
      for (const m of t.extraGames) {
        validateMatch(m)
        check(m.extra===true && validDate(m.date), 'Ungültiges Zusatzspiel.')
        for (const ref of [m.roundId,m.after]) check(ref===undefined || typeof ref==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(ref))
      }
      const error = validateRound(t.extraGames,t.players,true)
      if (error) throw new RequestError(400,error)
    }
    for (const round of t.rounds) {
      addId(roundIds, round?.id)
      const group = t.classic && round===t.rounds[0]
      check(round.omittedGroupGames===undefined || (group && Array.isArray(round.omittedGroupGames)))
      // An active generator can be paused with an empty window. It still owns
      // the round and its clock. A group can also lose its last fixture.
      check(validDate(round.date) && Array.isArray(round.matches) && (round.matches.length || round.rolling || group))
      check(round.ended === undefined || ['admin','time','limit','next','tournament'].includes(round.ended))
      check(round.sequential === undefined || typeof round.sequential === 'boolean')
      check(round.rolling === undefined || (typeof round.rolling === 'boolean' && (!round.rolling || round.sequential)))
      check(round.king===undefined || typeof round.king==='boolean' && (!round.king || round.rolling && !t.classic))
      check(round.challenge===undefined || typeof round.challenge==='boolean' && (!round.challenge ||
        !t.classic && !round.rolling && round.matches.length===1 && round.matches[0]?.a?.length===1 && round.matches[0]?.b?.length===1))
      if (!round.ended && (round.king || round.challenge) &&
          (q?.roundId===round.id || round.matches.some(m=>!m?.skipped && !m?.score))) {
        check(round.king ? q?.king && round.format===q.format : q?.challenge,
          'Beende die aktuelle Partie oder Runde, bevor du den Modus wechselst.')
      }
      check(round.format === undefined || ['auto','mixed','double','single'].includes(round.format))
      check(round.strategy === undefined || ['balanced','throughput'].includes(round.strategy))
      if (t.classic) check(round.matches.length <= 4096, 'Zu viele Partien in dieser Turnierphase.')
      else check(round.rolling || !round.sequential || round.matches.length <= 100, 'Höchstens 100 Spiele pro Auslosung.')
      for (const match of round.matches) {
        validateMatch(match)
        check(match.extra===undefined, 'Zusatzspiele gehören nicht zur Auslosung.')
        check(!round.ended || match.score || match.skipped, 'Eine beendete Runde darf keine offenen Spiele enthalten.')
        check(!t.finished || match.skipped || match.score !== null, 'Vor dem Turnierende müssen alle Ergebnisse eingetragen sein.')
      }
      const error = round.matches.length && validateRound(round.matches, t.players, round.sequential)
      if (error) throw new RequestError(400, error)
    }
    if (t.classic !== undefined) validateClassic(t)
  }
}

async function readJson<T>(request: IncomingMessage, limit: number): Promise<T> {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'JSON erwartet.')
  }
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > limit) throw new RequestError(413, 'Der Datenbestand ist zu groß.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new RequestError(400, 'Ungültiges JSON.')
  }
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.mp3': 'audio/mpeg', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json',
}

async function serveFile(root: string, pathname: string, response: ServerResponse, branding:ReturnType<typeof createBranding>) {
  const route = extname(pathname) ? pathname : '/index.html'
  const type = route === '/THIRD_PARTY_LICENSES.txt' ? 'text/plain; charset=utf-8' : mime[extname(route).toLowerCase()]
  if (route === '/kickerboard-192.png' || route === '/kickerboard-512.png') {
    const png = branding.icon(route === '/kickerboard-192.png' ? 192 : 512)
    if (png) {
      response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' })
      response.end(png)
      return
    }
  }
  const path = await realpath(resolve(root, '.' + route)).catch(() => null)
  if (!type || !path?.startsWith(root + sep)) throw new RequestError(404, 'Datei nicht gefunden.')
  let file:Buffer|string = await readFile(path)
  // Apply the shared identity before React loads, including for browsers
  // fetching just the installation manifest or a home-screen icon.
  if (route === '/index.html' || route === '/manifest.webmanifest') {
    const {title,icon,revision} = branding.read()
    const suffix = revision ? '?v='+revision : ''
    if (route === '/manifest.webmanifest') {
      const manifest = JSON.parse(file.toString('utf8'))
      manifest.name = manifest.short_name = title
      if (icon) for (const entry of manifest.icons) entry.src += suffix
      file = JSON.stringify(manifest)
    } else {
      const escaped = title.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
      let html = file.toString('utf8').replace('href="/manifest.webmanifest"', 'href="/manifest.webmanifest'+suffix+'"')
      if (icon) html = html.replace('type="image/svg+xml" href="/mark.svg"', 'type="image/png" href="'+icon+'"')
        .replace('href="/kickerboard-192.png"', 'href="/kickerboard-192.png'+suffix+'"')
      file = html.replace('<title>Kickerboard</title>', () => '<title>'+escaped+'</title>')
    }
  }
  response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' })
  response.end(file)
}

export function createServer({
  database = 'data/kicker.sqlite',
  root = 'dist',
  tls = undefined as ReturnType<typeof localHttps>,
  httpHostname = undefined as string | undefined,
  demo = process.env.DEMO !== '0',
  cameraSource = localSource,
  pushSender = undefined as Parameters<typeof createPush>[1],
  updateFetch = fetch,
  botKey = '',
  telegramFetch = fetch,
  installer = undefined as ManagedUpdate | undefined,
  adminKey = randomBytes(32).toString('base64url'),
} = {}) {
  mkdirSync(dirname(database), { recursive: true })
  const db = new DatabaseSync(database)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      version INTEGER NOT NULL,
      payload TEXT NOT NULL
    );
  `)
  const version = db.prepare('SELECT version FROM state WHERE id = 1')
  const current = db.prepare('SELECT payload FROM state WHERE id = 1')
  if (!version.get()) {
    const state = seed()
    if (!demo) {
      state.players = []
      state.tournaments = []
    }
    validateState(state)
    db.prepare('INSERT OR IGNORE INTO state VALUES (1, ?, ?)').run(state.version, JSON.stringify(state))
  }
  // Compare and update in one SQL statement so competing devices cannot overwrite each other.
  const update = db.prepare('UPDATE state SET version = version + 1, payload = ? WHERE version = ?')
  const auth = createAuth(db,adminKey)
  const updatesCheck = createUpdateCheck(db,updateFetch)
  const branding = createBranding(db)
  const network = createNetworkSettings(db, tls, httpHostname)
  const shareAddresses = createShareAddresses()
  function networkInfo() {
    const address = server.address()
    return network.info(address && typeof address !== 'string' ? address.port : 3000)
  }
  // Credential-bearing links and the private CLI share the same trust check.
  // Pi2help's shared address is an exact .home.arpa origin advertised over
  // loopback. Ordinary LAN names still need independent local confirmation.
  async function loginAddresses(info:ReturnType<typeof networkInfo>) {
    const links = await shareAddresses()
    const host = links.lan && new URL(links.lan).hostname
    const trusted = host && (network.knownHost(host) ||
      info.adminSharing.origins.some(origin=>new URL(origin).hostname === host))
    return {...links,lan:trusted ? links.lan : null}
  }
  const gallery = createGallery(db)
  const liveGoals = createLiveGoals(db)
  const reactions = createReactions(db)
  const tournamentStats = createTournamentStats(db)
  const push = createPush(db,pushSender)
  const camera = createCamera(cameraSource, network.knownHost)
  const load = ():State => JSON.parse(current.get()!.payload as string)
  // Keep the roster available for frequent camera and session checks. Mutating
  // routes always read an independent copy so a rejected edit cannot leak out.
  let cached:State | undefined
  function snapshot() {
    if (!cached || version.get()!.version !== cached.version) cached = load()
    return cached
  }
  const telegram = createTelegram(db,adminKey,botKey,telegramFetch,auth.linkedSession,{
    snapshot:()=>{applyDeadlines();return snapshot()},
    live:liveGoals.read,
    apply:telegramAction,
  })
  // Populate the counters when opening a pre-live-scoring database. Keep the
  // state read and counter initialization together during a concurrent restart.
  db.exec('BEGIN IMMEDIATE')
  try {
    const initial = snapshot()
    if (installer) validateState(initial)
    liveGoals.sync(initial)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    db.close()
    throw error
  }
  function commit(state:State, scoreChange?:ScoreChange) {
    // A session refresh may reconcile the cached copy itself.
    const before = state === cached ? load() : snapshot()
    const expected = state.version++
    const payload = JSON.stringify(state)
    if (Buffer.byteLength(payload) > 32*1024*1024) throw new RequestError(413,'Speicherlimit erreicht.')
    db.exec('BEGIN IMMEDIATE')
    try {
      if (!update.run(payload, expected).changes) throw new RequestError(409, 'Die Daten wurden inzwischen geändert. Bitte erneut versuchen.')
      if (scoreChange) liveGoals.confirm(scoreChange)
      liveGoals.sync(state)
      auth.prune(state)
      telegram.prune(state)
      const kept = new Set(state.tournaments.map(t=>t.id))
      if (before.tournaments.some(t=>!kept.has(t.id))) gallery.prune(state)
      reactions.prune(state)
      push.prune()
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      cached = undefined
      throw error
    }
    camera.prune(state)
    telegram.changed(before,state,scoreChange)
    void push.update(before,state).catch(()=>console.warn('Spielaufruf konnte nicht zugestellt werden.'))
    return payload
  }
  function refresh(state:State) {
    let changed = false
    for (const t of state.tournaments) if (reconcile(t)) changed = true
    return changed
  }
  // The clock may expire between polls, including while a score dialog is open.
  // Persist the closure first, even when the subsequent write must be rejected.
  function applyDeadlines() {
    const state = snapshot()
    const now = Date.now()
    let changed = false
    for (const t of state.tournaments) {
      const q = t.queue
      if (q?.mode === 'rolling' && (q.running || q.roundId) && remainingTime(q,now) === 0) {
        if (reconcile(t,now)) changed = true
      }
    }
    if (changed) commit(state)
  }
  // Both entry points share scoring, participation, planning and commit
  // checks. The bot may only submit the current game's initial result.
  function telegramAction(session:Session,id:string,action:TelegramAction):string {
    try {
      const state=load()
      const t=state.tournaments.find(t=>t.id===id)
      if(!t || t.finished) throw new RequestError(409,'Dieses Turnier ist nicht mehr aktiv.')
      let note:string
      let change:ScoreChange|undefined
      if(action.kind==='score') {
        const match=queued(t)[0]
        const live=liveGoals.read(id)
        if(!match || match.id!==action.matchId || match.score || live.revision!==action.revision)
          throw new RequestError(409,'Die Partie hat sich geändert. Prüfe /live.')
        change={tournamentId:id,match:structuredClone(match),score:action.score,
          ...(live.goals.length ? {liveRevision:live.revision} : {})}
        changeScore(state,change,session)
        note='Ergebnis '+action.score.join(':')+' gespeichert.'
      } else if(action.kind==='join'||action.kind==='pause'||action.kind==='resume') {
        const join=action.kind==='join'
        applyPlayerAction(join?'/api/player/join':'/api/player/pause',state,session,{tournamentId:id,pause:action.kind==='pause'})
        note=join?'Du bist angemeldet.':action.kind==='pause'?'Du pausierst jetzt.':'Du spielst wieder mit.'
      } else {
        if(!session.admin) throw new RequestError(403,'Nur für die Turnierleitung.')
        if(action.kind==='registrationOpen'||action.kind==='registrationClose') {
          if(t.classic?.groups) throw new RequestError(409,'Die Gruppen wurden bereits ausgelost.')
          t.registration=action.kind==='registrationOpen'
          note=t.registration?'Anmeldung geöffnet.':'Anmeldung geschlossen.'
        } else {
          const pause=action.kind==='pauseQueue'
          if(!controlRound(t,pause?'pause':'resume')) throw new RequestError(409,'Die laufende Planung kann gerade nicht geändert werden.')
          note=pause?'Planung pausiert.':'Planung fortgesetzt.'
        }
      }
      validateState(state)
      if(refresh(state)) validateState(state)
      commit(state,change)
      return note
    } catch (e) {
      if(e instanceof RequestError || e instanceof LiveGoalError) throw new TelegramRequestError(e.status,e.message)
      throw e
    }
  }
  const handler: http.RequestListener = async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    try {
      if (installer && !installer.available()) throw new RequestError(503,'Kickerboard startet gerade neu.')
      const url = new URL(request.url || '/', 'http://localhost')
      const pathname = decodeURIComponent(url.pathname)
      check(!pathname.includes('\0'))
      const read = request.method === 'GET' || request.method === 'HEAD'
      if (!pathname.startsWith('/api/')) {
        if (!read) throw new RequestError(405, 'Methode nicht erlaubt.')
        return await serveFile(resolve(root), pathname, response, branding)
      }
      response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      if (['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'] || '')) {
        throw new RequestError(403, 'Zugriff von einer anderen Seite ist nicht erlaubt.')
      }
      if (pathname === '/api/share-addresses') {
        if (request.method !== 'GET') throw new RequestError(405, 'Nur GET ist möglich.')
        return response.end(JSON.stringify(await shareAddresses()))
      }
      if (pathname === '/api/health') {
        if (!directLocalRequest(request)) throw new RequestError(403, 'Nur direkt auf dem Server verfügbar.')
        if (!read) throw new RequestError(405, 'Nur GET und HEAD sind möglich.')
        if (!version.get()) throw new RequestError(503, 'Datenbank nicht bereit.')
        const info = networkInfo()
        // Avoid a recursive request to Pi2help during routine health checks.
        const links = request.headers['x-kickerboard-links'] === '1' ? await loginAddresses(info) : undefined
        return response.end(JSON.stringify({app:'kickerboard',status:'ok',version:appVersion,
          database:'ok',uptimeSeconds:Math.floor(process.uptime()),...info.sharing,links}))
      }
      if (read && (pathname === '/api/version' || pathname === '/api/state')) applyDeadlines()
      if (read && pathname === '/api/version') return response.end(JSON.stringify(version.get()))
      if (request.headers.origin && !read) {
        if (!URL.canParse(request.headers.origin)) throw new RequestError(403, 'Ungültige Herkunft.')
        const origin = new URL(request.headers.origin)
        if (origin.host !== request.headers.host && origin.host !== request.headers['x-forwarded-host'] && origin.host !== process.env.CODEX_PREVIEW_HOST) throw new RequestError(403, 'Ungültige Herkunft.')
      }
      const stateRoute = pathname === '/api/state'
      const live = /^\/api\/live\/([\w-]{1,100})$/.exec(pathname)
      if (live && !read && request.method!=='POST') throw new RequestError(405,'Methode nicht erlaubt.')
      const brandRoute = pathname === '/api/branding'
      if (brandRoute && request.method !== 'POST') throw new RequestError(405,'Nur POST ist möglich.')
      const deleteTournament = pathname === '/api/tournament/delete' && request.method === 'POST'
      const deleteGame = pathname === '/api/game/delete' && request.method === 'POST'
      if (read && stateRoute) return response.end(current.get()!.payload as string)
      const stats = /^\/api\/tournament-stats(?:\/([\w-]{1,100}))?$/.exec(pathname)
      if (stats && !read) throw new RequestError(405, 'Nur GET und HEAD sind möglich.')
      const install = pathname === '/api/updates/install'
      const polling = pathname === '/api/updates/polling'
      const telegramQr = pathname==='/api/telegram/qr'
      if(telegramQr && request.method!=='POST') throw new RequestError(405,'Nur POST ist möglich.')
      if ((polling || pathname==='/api/telegram') && !['GET','POST'].includes(request.method || ''))
        throw new RequestError(405,'Methode nicht erlaubt.')
      const updates = install || pathname === '/api/updates' || pathname === '/api/updates/download' || pathname === '/api/updates/status'
      if (updates && request.method !== (install ? 'POST' : 'GET')) throw new RequestError(405,'Methode nicht erlaubt.')
      const cam = pathname.startsWith('/api/camera/')
      const album = pathname.startsWith('/api/gallery/')
      const reacting = pathname === '/api/reactions' || pathname.startsWith('/api/reactions/')
      const testPush = pathname === '/api/push/test'
      const notifications = testPush || pathname === '/api/push'
      if (testPush && request.method !== 'POST') throw new RequestError(405,'Methode nicht erlaubt.')
      const cameraAction = cam && (pathname.endsWith('/host') || pathname.endsWith('/gain')) && request.method === 'POST'
      const noBody = (album || notifications) && request.method === 'DELETE'
      // A replacement may include both the original and new 250,000-character photo.
      const limit = stateRoute ? 32*1024*1024 : brandRoute ? 2200000 : album ? 1510000
        : pathname === '/api/player/profile' ? 510000 : pathname.startsWith('/api/player/') ? 300000 : 16384
      const body = !read && !noBody && (!cam || cameraAction) ? await readJson<Record<string,unknown>>(request,limit) : {}
      if (live || (!read && (stateRoute || deleteTournament || deleteGame || pathname === '/api/score' || pathname === '/api/round' || pathname === '/api/extra-game'))) applyDeadlines()
      const latest = cam || read || album || reacting || notifications || brandRoute || live || telegramQr ? snapshot() : load()
      const session = auth.identify(request,response,latest)
      if(telegramQr) return response.end(JSON.stringify(await telegram.qr(auth.current(request),body)))
      if(pathname==='/api/telegram') {
        const result=await telegram.settings(auth.current(request),read ? undefined : body)
        return response.end(JSON.stringify(result))
      }
      if(polling) {
        if(!session.admin || session.playerId) throw new RequestError(403,'Nur die Hauptleitung darf die Update-Suche verwalten.')
        if(!read) {
          check(typeof body?.enabled==='boolean')
          updatesCheck.set(body.enabled)
        }
        return response.end(JSON.stringify(await updatesCheck.read(read && url.searchParams.get('check')==='1')))
      }
      if (live) {
        const id = live[1]
        const tournament = latest.tournaments.find(t=>t.id===id)
        if (!tournament) throw new RequestError(404,'Turnier nicht gefunden.')
        const counter = read ? liveGoals.read(id) : liveGoals.change(tournament,session,body)
        return response.end(JSON.stringify(counter))
      }
      if (brandRoute) {
        if (!session.admin) throw new RequestError(403,'Nur für die Turnierleitung.')
        return response.end(JSON.stringify(branding.update(body)))
      }
      if (updates) {
        if (!session.admin || session.playerId) throw new RequestError(403, 'Nur die Hauptleitung kann Updates abrufen.')
        if (pathname === '/api/updates/status') {
          return response.end(JSON.stringify(installer?.status() ?? {current:appVersion,phase:'ready'}))
        }
        if (install) {
          if (!installer) throw new RequestError(409,'Automatische Installation ist nur im startfertigen Paket möglich.')
          if (!body || body.confirm !== true || typeof body.version !== 'string' || url.search ||
              Object.keys(body).some(key=>key !== 'version' && key !== 'confirm')) {
            throw new RequestError(400,'Bitte die Version und den Neustart ausdrücklich bestätigen.')
          }
          const restart = await installer.prepare(body.version,updateFetch)
          response.writeHead(202,{'Connection':'close'})
          response.end(JSON.stringify({version:body.version}))
          // The confirmed installation belongs to the server even if the browser disconnects.
          restart()
          return
        }
        const versions = url.searchParams.getAll('version')
        const download = pathname === '/api/updates/download'
        if (download && versions.length !== 1) throw new RequestError(400, 'Bitte genau eine Versionsnummer angeben.')
        const result = await getUpdate(download ? versions[0] : undefined, updateFetch)
        if (!Buffer.isBuffer(result)) {
          updatesCheck.remember(result)
          return response.end(JSON.stringify(installer ? {...result,installable:true} : result))
        }
        response.setHeader('Content-Type', 'application/zip')
        response.setHeader('Content-Disposition', 'attachment; filename="Kickerboard.zip"')
        response.setHeader('Content-Length', result.length)
        return response.end(result)
      }
      if (stats) {
        const id = stats[1]
        if (!id && !session.admin) throw new RequestError(403, 'Nur die Turnierleitung kann die Gesamtübersicht abrufen.')
        const list = id ? latest.tournaments.filter(t => t.id === id) : latest.tournaments
        if (id && !list.length) throw new RequestError(404, 'Turnier nicht gefunden.')
        const payload = JSON.stringify({ items: tournamentStats(list) })
        const tag = '"' + createHash('sha256').update(payload).digest('hex') + '"'
        response.setHeader('ETag', tag)
        if (request.headers['if-none-match']?.split(',').some(v => v.trim() === '*' || v.trim().replace(/^W\//, '') === tag)) {
          response.statusCode = 304
          return response.end()
        }
        return response.end(payload)
      }
      if (notifications || album || reacting) {
        check(body && typeof body === 'object' && !Array.isArray(body))
        const method = read ? 'GET' : request.method!
        const sid = auth.current(request)
        const result = testPush ? await push.test(session,sid)
          : notifications ? push.handle(method,body,session,sid)
          : (album ? gallery : reactions).handle(pathname,method,body,latest,session,sid,request.headers['if-none-match'])
        response.statusCode = result.status
        if ('etag' in result && typeof result.etag === 'string') response.setHeader('ETag', result.etag)
        if (result.status === 304) return response.end()
        if (result.body instanceof Uint8Array) {
          response.setHeader('Content-Type','image/jpeg')
          return response.end(result.body)
        }
        return response.end(JSON.stringify(result.body))
      }
      if (read && pathname === '/api/session') {
        if (refresh(latest)) commit(latest)
        return response.end(JSON.stringify({version:latest.version,session,branding:branding.read(),...(installer ? {appVersion} : {})}))
      }
      if (pathname === '/api/network/settings') {
        if (!session.admin || session.playerId) throw new RequestError(403,'Nur die Hauptleitung darf die Hauptadresse verwalten.')
        if (!read && request.method !== 'POST') throw new RequestError(405,'Nur GET und POST sind möglich.')
        if (!read) network.update(body)
        const links = read ? await shareAddresses() : undefined
        return response.end(JSON.stringify({...networkInfo().settings,sharedOrigin:links?.shared,httpsOrigin:links?.https}))
      }
      if (read && pathname === '/api/network') {
        if (!session.admin) throw new RequestError(403,'Nur für die Turnierleitung.')
        const info = networkInfo()
        const adminQr = !session.playerId && request.headers['x-kickerboard-admin-qr'] === '1'
        const playerQr = request.headers['x-kickerboard-player-qr'] === '1'
        if (!adminQr && !playerQr) return response.end(JSON.stringify(info.sharing))
        return response.end(JSON.stringify({...(adminQr ? info.adminSharing : info.sharing),vpn:await loginAddresses(info)}))
      }
      if (cam) return await camera(pathname,request,response,latest,session,body)
      if (request.method === 'POST' && pathname.startsWith('/api/auth/')) {
        if (auth.handle(pathname,request,response,body,latest,session)) {
          push.prune()
          return
        }
        throw new RequestError(404,'Unbekannte Anmeldeaktion.')
      }
      if (pathname === '/api/art') {
        if (!session.admin) throw new RequestError(403,'Nur für die Turnierleitung.')
        const serverKey = process.env.OPENAI_API_KEY?.trim()
        if (read) return response.end(JSON.stringify({configured: !!serverKey}))
        if (request.method !== 'POST') throw new RequestError(405,'Methode nicht erlaubt.')
        check(typeof body?.prompt === 'string' && body.prompt.trim() && body.prompt.length <= 3000)
        const icon = body.kind === 'icon'
        if (icon) check(serverKey, 'Für die Symbolerstellung muss OPENAI_API_KEY auf dem Server hinterlegt sein.')
        const key = !icon && typeof body.key === 'string' && body.key.trim() || serverKey
        check(key, 'Bitte gib einen OpenAI-Schlüssel ein oder setze OPENAI_API_KEY auf dem Server.')
        try {
          const image = await generateArt(body.prompt,key,fetch,icon ? 'icon' : 'tournament')
          return response.end(JSON.stringify({image}))
        } catch (e) {
          throw new RequestError(502, e instanceof ArtError ? e.message : 'OpenAI ist gerade nicht erreichbar.')
        }
      }
      let state = latest
      let bind: string | null = null
      if (deleteTournament) {
        if (!session.admin) throw new RequestError(403, 'Nur die Turnierleitung kann Turniere löschen.')
        check(typeof body?.tournamentId === 'string' && Number.isSafeInteger(body.version))
        const index = state.tournaments.findIndex(t => t.id === body.tournamentId)
        if (index < 0) throw new RequestError(409, 'Das Turnier wurde bereits gelöscht.')
        if (body.version !== state.version) {
          throw new RequestError(409, 'Die Daten haben sich geändert. Prüfe das Turnier vor dem Löschen erneut.')
        }
        // Removing the tournament drops its queue and extra games. commit()
        // prunes associated media and reactions.
        state.tournaments.splice(index, 1)
      } else if (deleteGame) {
        check(typeof body?.tournamentId==='string' && typeof body.matchId==='string' && Number.isSafeInteger(body.version))
        const t = state.tournaments.find(t=>t.id===body.tournamentId)
        if (!session.admin && (!session.playerId || !t?.players.includes(session.playerId))) {
          throw new RequestError(403,'Nur Teilnehmer und die Turnierleitung dürfen Spiele löschen.')
        }
        if (!t || t.finished || body.version!==state.version) {
          throw new RequestError(409,'Das Turnier hat sich geändert. Bitte prüfe den aktuellen Spielplan.')
        }
        const round = t.rounds.find(r=>r.matches.some(m=>m.id===body.matchId))
        const games = round?.matches ?? t.extraGames ?? []
        const index = games.findIndex(m=>m.id===body.matchId)
        if (index<0 || !canDeleteGame(t,games[index],session)) {
          throw new RequestError(409,'Diese Partie ist nicht mehr offen oder gehört zu den Playoffs.')
        }
        const counter = liveGoals.read(t.id)
        if (counter.matchId===body.matchId && counter.goals.length) {
          throw new RequestError(409,'Für diese Partie wurden bereits Tore gezählt. Das Spiel bleibt erhalten.')
        }
        if (round && t.classic) {
          // Map back to the original round-robin draw even after several deletions.
          const omitted = round.omittedGroupGames ??= []
          let original = index
          for (const n of omitted) if (n<=original) original++
          omitted.push(original)
          omitted.sort((a,b)=>a-b)
        }
        games.splice(index,1)
        if (!round && !games.length) delete t.extraGames
        if (round && !games.length && !round.rolling && !t.classic) {
          t.rounds.splice(t.rounds.indexOf(round),1)
          for (const m of t.extraGames ?? []) if (m.roundId===round.id) delete m.roundId
        }
      } else if (pathname === '/api/extra-game' && request.method === 'POST') {
        check(typeof body?.tournamentId==='string' && Number.isSafeInteger(body.version))
        const t = state.tournaments.find(t=>t.id===body.tournamentId)
        if (!session.admin && (!t || !canInsertGame(t,session))) {
          throw new RequestError(403,'Du darfst in diesem Turnier keine Spiele einschieben.')
        }
        if (!t || t.finished || body.version!==state.version) {
          throw new RequestError(409,'Das Turnier hat sich geändert. Prüfe die Auswahl und den aktuellen Spielplan.')
        }
        const {a,b} = body
        check(Array.isArray(a) && Array.isArray(b),'Bitte beide Seiten besetzen.')
        const game = {id:randomUUID(),a,b,score:null,extra:true as const,date:roundDate(t,Date.now())}
        const error = validateRound([game],t.players,true)
        if (error) throw new RequestError(400,error)
        check(![...a,...b].some(id=>t.paused?.includes(id)), 'Pausierte Spieler können nicht eingeplant werden.')
        const live = liveGoals.read(t.id)
        if (!live.goals.length) delete t.resumeAfter
        const last = t.rounds.at(-1)
        const extras = t.extraGames ??= []
        extras.push({...game,
          ...(last && !last.ended ? {roundId:last.id} : {}),
          ...(live.goals.length && live.matchId ? {after:live.matchId} : {}),
        })
      } else if (pathname === '/api/round' && request.method === 'POST') {
        if (!session.admin) throw new RequestError(403, 'Nur die Turnierleitung kann die Runde steuern.')
        const command = body?.action
        check(command === 'start' || command === 'pause' || command === 'resume' || command === 'end' || command === 'redraw')
        check(body.keepFirst === undefined || typeof body.keepFirst === 'boolean')
        check(body.includePostponed === undefined || typeof body.includePostponed === 'boolean')
        check(body.roundId === undefined || (typeof body.roundId === 'string' && body.roundId.length>0))
        const t = state.tournaments.find(t => t.id === body.tournamentId)
        const options = {roundId:body.roundId,keepFirst:body.keepFirst === true,includePostponed:body.includePostponed === true}
        if (!t || body.version !== state.version || !controlRound(t,command,Date.now(),options)) {
          throw new RequestError(409,'Die Runde hat sich geändert. Prüfe den aktuellen Spielplan.')
        }
      } else if (pathname === '/api/score' && request.method === 'PATCH') {
        changeScore(state,body as ScoreChange,session)
      } else if (pathname.startsWith('/api/player/') && request.method === 'POST') {
        bind = applyPlayerAction(pathname,state,session,body)
      } else if (stateRoute && request.method === 'PUT') {
        if (!session.admin) throw new RequestError(403, 'Nur für die Turnierleitung.')
        state = body as unknown as State
      } else throw new RequestError(404, 'Unbekannte API.')
      validateState(state)
      if (stateRoute) preserveScoring(latest, state)
      // Reinstating a postponed fixture from the shortcut or roster
      // must not discard a live counter, even in a one-game rolling window.
      if (stateRoute || pathname==='/api/player/resume') {
        const previous = new Map(snapshot().tournaments.map(t=>[t.id,t.paused]))
        for (const t of state.tournaments) {
          if (!previous.get(t.id)?.some(id=>!t.paused?.includes(id))) continue
          const live = liveGoals.read(t.id)
          if (live.goals.length && live.matchId && queued(t)[0]?.id!==live.matchId) t.resumeAfter=live.matchId
        }
      }
      if (refresh(state)) validateState(state)
      const payload = commit(state,pathname==='/api/score' ? body as ScoreChange : undefined)
      if (bind) auth.bind(request,response,bind)
      response.end(payload)
    } catch (error) {
      request.resume()
      const known = error instanceof RequestError || error instanceof NetworkError || error instanceof UpdateError || error instanceof BrandingError || error instanceof LiveGoalError || error instanceof TelegramRequestError
      if (known || error instanceof URIError) {
        response.statusCode = known ? error.status : 400
        response.end(JSON.stringify({ error: error.message }))
      } else {
        console.error(error)
        response.statusCode = 500
        response.end(JSON.stringify({ error: 'Interner Serverfehler.' }))
      }
    }
  }
  const server = tls ? httpsServer({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2'},handler) : httpServer(handler)
  server.once('listening',()=>{void telegram.start()})
  // End live audio responses before waiting for HTTP connections to drain.
  const close = server.close.bind(server)
  server.close = callback => {
    telegram.close()
    camera.close()
    return close(callback)
  }
  server.once('close', () => { telegram.close(); camera.close(); db.close() })
  return Object.assign(server,{networkInfo})
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const worker = process.env.KICKERBOARD_WORKER === '1' && !!process.send
  if (!worker && existsSync(resolve(import.meta.dirname,'release.json'))) {
    const { supervise } = await import('./src/supervisor.ts')
    await supervise(import.meta.dirname,process.argv.slice(2))
  } else startServer(worker)
}

function startServer(worker:boolean) {
  // Only accept application settings. Explicit environment variables win.
  if (existsSync('.env')) {
    const config = parseEnv(readFileSync('.env','utf8'))
    for (const name of ['BOT_KEY','OPENAI_API_KEY','OPENAI_IMAGE_MODEL','PUSH_SUBJECT','HTTPS','HTTP_HOST','HTTPS_HOST','HTTPS_KEY','HTTPS_CERT','PORT','PI2HELP_PORT']) {
      if (config[name]) process.env[name] ??= config[name]
    }
  }
  // Node's built-in fetch does not use a system HTTPS proxy by default.
  if ((process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy)
      && process.env.NODE_USE_ENV_PROXY !== '0') {
    if (typeof http.setGlobalProxyFromEnv === 'function') http.setGlobalProxyFromEnv()
    else if (process.env.NODE_USE_ENV_PROXY !== '1') console.warn('Für den HTTPS-Proxy bitte Node.js aktualisieren oder mit --use-env-proxy starten.')
  }
  const listenPort = Number(process.env.PORT ?? 3000)
  const tls = localHttps()
  const httpHostname = tls ? undefined : httpHost(process.env.HTTP_HOST)
  mkdirSync('data',{recursive:true})
  const file = 'data/admin.key'
  if (!existsSync(file)) writeFileSync(file,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600})
  const adminKey = readFileSync(file,'utf8').trim()
  if (!/^[a-zA-Z0-9_-]{32,100}$/.test(adminKey)) throw new Error('Ungültiger Admin-Schlüssel.')
  const root = resolve(import.meta.dirname,'dist')
  const installer = worker ? managedUpdate(process.cwd(),release=>{
    process.send!({type:'install',...release},(error:Error|null)=>shutdown(error ? 1 : 0))
  }) : undefined
  const server = createServer({adminKey,tls,httpHostname,root,installer,botKey:process.env.BOT_KEY})
  let closing = false
  function shutdown(code:number) {
    if (closing) return
    closing = true
    server.close(()=>process.exit(code))
    // Long-lived camera streams must not keep the database open indefinitely.
    setTimeout(()=>server.closeAllConnections(),1200).unref()
  }
  if (installer) {
    process.on('disconnect',()=>shutdown(1))
    process.on('message',(message:{type:string,state:UpdateState})=>{
      if (message.type === 'stop') shutdown(0)
      if (message.type === 'activate' && !closing) installer.activate(message.state)
    })
  }
  server.listen(listenPort, '0.0.0.0', () => {
    if (installer) {
      // The server can read the existing database, loaded its dependencies and TLS
      // credentials, and has bound the real port. Verify the web build as well.
      if (!readFileSync(resolve(root,'index.html'),'utf8').includes('/assets/')) throw new Error('Web-Build fehlt.')
      process.send!({type:'ready',version:appVersion})
    }
    const {settings:{port}, sharing:{origins}, hint} = server.networkInfo()
    const local = webOrigin(tls ? 'https' : 'http',tls && !tls.rootPath ? tls.host : 'localhost',port)
    console.log(`\nKickerboard im Browser öffnen → ${local}`)
    // The managed service discards stdout to keep the private URL out of the
    // journal. Send only public addresses to its journal stream.
    const printAddress = process.env.KICKERBOARD_SERVICE === '1' ? console.error : console.log
    for (const origin of origins) printAddress('Handy oder PC im selben Netzwerk → ' + origin)
    if (hint) printAddress('Per mDNS erreichbar, falls Avahi den Gerätenamen veröffentlicht → ' + webOrigin('http',hint,port))
    if (tls) {
      const hosts = tls.lanHosts ?? [tls.host]
      if (!hosts.length) {
        console.warn('Keine private IPv4-Adresse gefunden. Verbinde den PC mit dem WLAN oder LAN und starte Kickerboard neu.')
      } else if (hosts.length > 1) {
        console.log('Wähle die IP im gemeinsamen WLAN oder LAN. Mit HTTPS_HOST in der .env kannst du die Adresse für Links festlegen.')
      }
      if (tls.rootPath) {
        console.log('Auf jedem Gerät einmalig nur diesem öffentlichen CA-Zertifikat vertrauen → ' + tls.rootPath)
        console.log('SHA-256-Fingerabdruck → ' + tls.fingerprint)
        console.log('Anleitung zur Einrichtung in der README.md. Private Schlüssel niemals weitergeben.')
      }
      if (hosts.length) console.log('Für Push die HTTPS-Adresse ohne Zertifikatswarnung öffnen und im Profil „Push aktivieren“ wählen.')
    } else if (!origins.length) console.log('Die Netzwerkadresse konnte nicht automatisch ermittelt werden.')
    if (process.env.KICKERBOARD_SERVICE === '1') return
    console.log(`\nGeheimer Admin-Zugang (nicht weitergeben) → ${local}/#admin/${adminKey}`)
    console.log('Bitte nur in einem vertrauten Netzwerk nutzen. Dieses Fenster offen lassen.')
    console.log('Zum Beenden Strg+C drücken.\n')
  })
}
