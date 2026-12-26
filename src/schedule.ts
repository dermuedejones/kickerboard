import { drawRound } from './draw.ts'
import type { DrawMode, Match, QueueSettings, Round, Tournament } from './types.ts'

export const queueDefaults: QueueSettings = {
  mode: 'manual', strategy: 'balanced', format: 'auto', window: 5, pause: 'postpone',
  running: false, startedAt: null, minutes: 0, limit: 0,
}

export const outstanding = (m:Match) => !m.score && !m.skipped

// Older imports have no timestamps. Break ties in schedule order.
export function latestResult(matches:Match[]) {
  return matches.reduce<Match|undefined>((latest,m) =>
    m.score && (m.playedAt ?? 0) >= (latest?.playedAt ?? 0) ? m : latest, undefined)
}

// Only this round can supply a defender. Correcting a result never silently
// replaces an already announced pairing. Explicit redraws use the current score.
export function defendingSide(round: Round | undefined) {
  const last = round && latestResult(round.matches)
  if (!last?.score) return
  const side = last.score[0] === 5 ? 'a' : 'b'
  return {side, ids:last[side], opponents:last[side === 'a' ? 'b' : 'a']} as const
}

function kingPairing(players:string[], history:Match[], q:QueueSettings, round?:Round) {
  const size = q.format === 'double' ? 2 : 1
  if (players.length < 2 * size) return
  const winner = defendingSide(round)
  // If a defender takes a break under the skip policy, draw two new sides.
  const defender = winner?.ids.length === size && winner.ids.every(id=>players.includes(id)) ? winner : undefined
  const last = round?.matches.at(-1)
  const replaced = last && !last.score ? [...last.a,...last.b] : []
  const pool = new Map(players.filter(id=>!defender?.ids.includes(id)).map(id=>[id,{
    id, count:0, seen:-1, tie:Math.random(), redraw:Number(replaced.includes(id)),
    rematch:Number(!!defender?.opponents.includes(id)),
  }]))
  history.forEach((match,i)=>{
    for (const id of [...match.a,...match.b]) {
      const player = pool.get(id)
      if (player) { player.count++; player.seen = i }
    }
  })
  // Give waiting players a turn before an immediate rematch. On an explicit
  // redraw, prefer a different challenger whenever the active pool permits it.
  const candidates = [...pool.values()].sort((a,b)=>
    a.redraw - b.redraw || a.rematch - b.rematch ||
    (q.strategy==='balanced' ? a.count - b.count : 0) || a.seen - b.seen || a.tie - b.tie)
  if (!defender) return drawRound(candidates.slice(0,2*size).map(p=>p.id),history,q.format)[0]
  const challengers = candidates.slice(0,size).map(p=>p.id)
  const [a,b] = defender.side==='a' ? [defender.ids,challengers] : [challengers,defender.ids]
  return {id:crypto.randomUUID(), a:[...a], b:[...b], score:null}
}

export function cancelGame(m:Match) {
  if (!outstanding(m)) return
  m.skipped = true
  m.cancelled = true
}

function endRound(round:Round, reason:NonNullable<Round['ended']>) {
  round.ended = reason
  round.matches.forEach(cancelGame)
}

// Draw against a copy, so the preview ignores cancelled reservations and a
// failed or abandoned start cannot change the actual schedule.
export function closedRound(round:Round, reason:'next'|'tournament') {
  if (round.ended) return round
  const copy = structuredClone(round)
  endRound(copy,reason)
  return copy
}

export function roundsBeforeStart(rounds:Round[]) {
  const last = rounds.at(-1)
  return last ? [...rounds.slice(0,-1),closedRound(last,'next')] : []
}

export function status(t: Tournament, m: Match): 'played' | 'removed' | 'skipped' | 'cancelled' | 'postponed' | 'pending' {
  if (m.score) return 'played'
  if (m.scoreRemoved) return 'removed'
  if (m.cancelled) return 'cancelled'
  if (m.skipped) return 'skipped'
  const paused = t.paused
  if (paused?.length && [...m.a, ...m.b].some(id => paused.includes(id))) {
    return t.queue?.pause === 'skip' ? 'skipped' : 'postponed'
  }
  return 'pending'
}

export function needsLateEntry(t:Tournament, m:Match) {
  const state = status(t,m)
  return state === 'cancelled' || state === 'skipped' || state === 'postponed'
}

export function rollingRound(t: Tournament) {
  const id = t.queue?.roundId
  return id ? t.rounds.find(r => r.id === id) : undefined
}

// Only reorder the filtered view, never the stored fixtures or their numbers.
function firstInLine(matches:Match[], id?:string) {
  if (id) {
    const index = matches.findIndex(m=>m.id===id)
    if (index>0) matches.unshift(...matches.splice(index,1))
  }
  return matches
}

// A manual insertion never consumes a draw slot, a title match or a playoff spot.
export function scheduled(t: Tournament): Match[] {
  const q = t.queue
  const pending = (matches:Match[]) => firstInLine(matches.filter(m=>status(t,m)==='pending'),t.resumeAfter)
  if (t.classic) return pending(t.rounds.at(-1)?.matches ?? [])
  if (q?.mode !== 'rolling') return pending(t.rounds.flatMap(r => r.matches))
  // A rolling round owns only its own window, including on legacy imports.
  return pending(rollingRound(t)?.matches ?? []).slice(0, q.window)
}

// Keep extras in creation order in storage. The newest playable one goes
// first, unless a live score was already being recorded at insertion time.
export function queued(t:Tournament): Match[] {
  const regular = scheduled(t)
  const extra = t.extraGames?.filter(m=>status(t,m)==='pending').reverse()
  if (!extra?.length) return regular
  return firstInLine([...extra,...regular],t.resumeAfter ?? extra[0].after)
}

// Score consumers include the separately dated games, unlike the draw and
// playoff routines that must see only the original rounds.
export function gameRounds(t:Tournament): Round[] {
  if (!t.extraGames?.length) return t.rounds
  return [...t.rounds, ...t.extraGames.map(m=>({id:m.id,date:m.date,matches:[m]}))]
}

export function extraGameCount(t:Tournament, round:Round) {
  return t.extraGames?.filter(m=>m.roundId===round.id && outstanding(m)).length ?? 0
}

// Called after schedule changes, including deadlines and explicit round ends.
export function reconcileExtras(t:Tournament) {
  if (!t.extraGames?.length) return false
  const ended = new Map(t.rounds.filter(r=>r.ended).map(r=>[r.id,r]))
  let changed = false
  for (const m of t.extraGames) {
    if (!outstanding(m)) continue
    const round = m.roundId ? ended.get(m.roundId) : undefined
    // Scoring the last live fixture can stop the generator. An extra
    // explicitly queued after that fixture still has to get its turn.
    if (!t.finished && round?.ended==='limit' && m.after && round.matches.some(g=>g.id===m.after && g.score)) {
      delete m.roundId
      changed = true
    } else if (t.finished || round) {
      cancelGame(m)
      changed = true
    } else if (status(t,m)==='skipped') {
      m.skipped = true
      changed = true
    }
  }
  // An old dependency must not come back when a score is removed or a
  // postponed player returns. Only an uninterrupted live game is protected.
  if (t.extraGames.some(m=>m.after)) {
    const current = queued(t)[0]?.id
    for (const m of t.extraGames) {
      if (m.after && (m.after!==current || !outstanding(m))) {
        delete m.after
        changed = true
      }
    }
  }
  return changed
}

export function stoppedQueue(q: QueueSettings): QueueSettings {
  const {roundId, pausedAt, pausedMs, ...settings} = q
  return {...settings, running: false, startedAt: null}
}

export function remainingTime(q: QueueSettings, now = Date.now()) {
  if (!q.minutes || q.startedAt === null) return null
  const elapsed = (q.pausedAt ?? now) - q.startedAt - (q.pausedMs ?? 0)
  return Math.max(0, q.minutes * 60_000 - Math.max(0, elapsed))
}

export type RoundAction = 'start' | 'pause' | 'resume' | 'end' | 'redraw'
export type RedrawOptions = { keepFirst?: boolean, includePostponed?: boolean }
type RoundOptions = RedrawOptions & { roundId?:string }

// Include playable games outside the visible window, e.g. after players return
// from a break. Both the confirmation dialog and the server use this selection.
export function redrawTargets(t: Tournament, options: RedrawOptions = {}) {
  const targets = new Set<Match>()
  const first = options.keepFirst ? scheduled(t)[0] : undefined
  for (const match of rollingRound(t)?.matches ?? []) {
    const state = status(t, match)
    if (match !== first && (state === 'pending' || (options.includePostponed && state === 'postponed'))) {
      targets.add(match)
    }
  }
  return targets
}

function redrawQueue(t: Tournament, options: RedrawOptions, now: number) {
  const q = t.queue!
  const round = rollingRound(t)
  if (!round || (!q.running && q.pausedAt === undefined) || remainingTime(q, now) === 0) return false
  const targets = redrawTargets(t, options)
  if (!targets.size) return false
  const players = activePlayers(t)
  const history: Match[] = []
  const unassigned = new Set(players)
  let played = 0
  for (const r of t.rounds) {
    for (const m of r.matches) {
      if (m.score) played++
      if (!m.score && status(t,m) !== 'pending') continue
      for (const id of [...m.a,...m.b]) unassigned.delete(id)
      // Discard the old reservations before calculating the new rotation.
      if (!targets.has(m)) history.push(m)
    }
  }
  if (q.limit && played >= q.limit) return false
  // Build the complete replacement before touching the round. New IDs prevent
  // a result submitted from an outdated score sheet landing on another game.
  const replacements = new Map<Match, Match>()
  for (const m of targets) {
    const next = q.king ? kingPairing(players, history, q, round)
      : draw(players, history, q.format, q.strategy, true, undefined, unassigned)[0]
    if (!next) return false
    for (const id of [...next.a,...next.b]) unassigned.delete(id)
    replacements.set(m, next)
    history.push(next)
  }
  round.matches = round.matches.map(m => replacements.get(m) ?? m)
  return true
}

// Run only on the server so different devices share a single clock and identity.
// A pause stops the timer and refills, but existing pairings can still be scored.
export function controlRound(t: Tournament, action: RoundAction, now = Date.now(), options: RoundOptions = {}): boolean {
  const q = t.queue
  if (t.finished || t.classic) return false
  if (!q || q.mode !== 'rolling') {
    if (action !== 'end') return false
    const manual = options.roundId ? t.rounds.find(r=>r.id===options.roundId) : t.rounds.at(-1)
    if (!manual || manual.ended) return false
    endRound(manual,'admin')
    return true
  }
  const round = rollingRound(t)
  if (options.roundId && round?.id !== options.roundId) return false
  if (action === 'redraw') return redrawQueue(t, options, now)
  if (action === 'start') {
    if (q.running || round) return false
    const previous = t.rounds
    t.rounds = roundsBeforeStart(previous)
    t.queue = {...stoppedQueue(q), running: true}
    reconcile(t, now)
    if (rollingRound(t)) return true
    t.rounds = previous
    t.queue = q
    return false
  }
  if (!round && !q.running) return false
  if (action === 'end') {
    if (round) endRound(round,'admin')
    t.queue = stoppedQueue(q)
    return true
  }
  if (action === 'pause' && q.running && round) {
    q.running = false
    q.pausedAt = now
    return true
  }
  if (action === 'resume' && round && !q.running && q.pausedAt !== undefined && remainingTime(q, now) !== 0) {
    if (q.limit && t.rounds.reduce((sum,r) => sum + r.matches.filter(m => m.score).length,0) >= q.limit) return false
    q.pausedMs = (q.pausedMs ?? 0) + Math.max(0, now - q.pausedAt)
    delete q.pausedAt
    q.running = true
    reconcile(t, now)
    return true
  }
  return false
}

function activePlayers(t: Tournament) {
  const paused = new Set(t.paused)
  return t.players.filter(id => !paused.has(id))
}

function draw(
  players: string[], history: Match[], mode: DrawMode, strategy: QueueSettings['strategy'],
  sequential: boolean, batchStart?: number, unassigned?: ReadonlySet<string>,
) {
  if (players.length < 2) return []
  if (strategy === 'throughput') {
    // In a manual round use everyone, splitting five into 3 + 2 rather than 4 + a bye.
    if (!sequential) return drawRound(players, history, mode, Math.random, true)
    if (mode === 'auto') mode = players.length >= 4 ? 'double' : players.length === 3 ? 'mixed' : 'single'
  }
  const minimum = { auto: 2, single: 2, mixed: 3, double: 4 }[mode]
  if (players.length < minimum) return []

  // Throughput spreads seats across the requested batch or current queue rotation.
  // Balancing looks back over the whole tournament, allowing late arrivals to catch up.
  const rotation = Math.ceil(players.length / minimum)
  const start = strategy === 'balanced' ? 0 : batchStart ?? history.length - history.length % rotation
  const usage = new Map(players.map(id => [id, { id, count: 0, last: -1, tie: Math.random() }]))
  history.forEach((m, index) => {
    for (const id of [...m.a, ...m.b]) {
      const entry = usage.get(id)
      if (!entry) continue
      if (index >= start) entry.count++
      entry.last = index
    }
  })
  const order = [...usage.values()].sort((a, b) => a.count - b.count || a.last - b.last || a.tie - b.tie)
  const lowest = order.filter(p => p.count === order[0].count)
  const pool = lowest.length < minimum ? order.slice(0, minimum) : lowest
  // A sequential draw only needs one match. Keep several alternative pairings for
  // the team optimizer, even for large fields where drawing a whole round is costly.
  const candidates = sequential ? pool.slice(0, 4 * minimum) : pool
  const games = drawRound(candidates.map(p => p.id), history, mode)
  // With a small window a newcomer could otherwise lose a random tie against
  // someone already in the old queue. Keep the chosen format and optimize teams.
  if (unassigned?.size && games.length) {
    const seats = [...games[0].a, ...games[0].b]
    const priority = lowest.filter(p => unassigned.has(p.id)).slice(0, seats.length).map(p => p.id)
    if (priority.some(id => !seats.includes(id))) {
      const selected = [...new Set([...priority, ...seats])].slice(0, seats.length)
      return drawRound(selected, history, seats.length === 4 ? 'double' : seats.length === 3 ? 'mixed' : 'single')
    }
  }
  return games
}

export function scheduleRound(
  t: Tournament, mode: DrawMode, strategy: QueueSettings['strategy'], count?: number,
): Match[] {
  if (t.classic) return []
  if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 100)) return []
  const history = t.rounds.flatMap(r => r.matches).filter(m => m.score || status(t, m) === 'pending')
  const available = activePlayers(t)
  // Preserve the familiar one-v-two rotation with exactly three active players.
  const format = mode === 'auto' && available.length === 3 ? 'mixed' : mode
  if (count === undefined) return draw(available, history, format, strategy, false)

  // Sequential games share the queue's rotation logic. Each pairing becomes
  // part of the local draw history before we choose the next one.
  const batchStart = history.length
  for (let i = 0; i < count; i++) {
    const [match] = draw(available, history, format, strategy, true, batchStart)
    if (!match) return []
    history.push(match)
  }
  return history.slice(batchStart)
}

export function roundDate(t: Tournament, now: number) {
  if (t.kind === 'day') return t.date
  const day = new Date(now)
  day.setMinutes(day.getMinutes() - day.getTimezoneOffset())
  return [t.date, t.rounds.at(-1)?.date ?? '', day.toISOString().slice(0, 10)].sort().at(-1)!
}

// The window is local to the current round. The existing tournament-wide game
// limit still includes reserved places in earlier rounds and postponed games.
export function reconcile(t: Tournament, now = Date.now()): boolean {
  let changed = reconcileSchedule(t,now)
  if (t.resumeAfter && (t.finished || queued(t)[0]?.id!==t.resumeAfter)) {
    delete t.resumeAfter
    changed = true
  }
  return reconcileExtras(t) || changed
}

function reconcileSchedule(t: Tournament, now: number): boolean {
  const q = t.queue
  if (!q) return false
  let changed = false
  if ((t.finished || q.mode !== 'rolling') && (q.roundId || q.pausedAt !== undefined)) {
    t.queue = stoppedQueue(q)
    changed = true
  }
  if (t.finished) return changed
  const running = q.mode === 'rolling' && q.running
  let round = rollingRound(t)
  if ((running || round) && remainingTime(q,now) === 0) {
    if (round) endRound(round,'time')
    t.queue = stoppedQueue(q)
    return true
  }
  // Pausing stops the clock, but players can still reach the game limit.
  if (!running && !(round && q.limit) && !(q.pause === 'skip' && t.paused?.length)) return changed
  const history: Match[] = []
  let played = 0
  let postponed = 0
  let ready = 0
  for (const r of t.rounds) {
    for (const m of r.matches) {
      const state = status(t, m)
      if (state === 'skipped' || state === 'cancelled' || state === 'removed') {
        if (!m.skipped) {
          m.skipped = true
          changed = true
        }
      } else if (state === 'postponed') {
        postponed++
      } else {
        if (state === 'played') played++
        else if (r === round) ready++
        history.push(m)
      }
    }
  }
  if ((running || round) && q.limit > 0 && played >= q.limit) {
    if (round) endRound(round,'limit')
    t.queue = stoppedQueue(q)
    return true
  }
  if (!running) return changed
  if (q.startedAt === null) {
    q.startedAt = now
    changed = true
  }
  // A postponed title match still reserves the only seat in the queue.
  const free = q.king ? 1 - ready - postponed : q.window - ready
  const slots = q.limit ? Math.min(free, q.limit - history.length - postponed) : free
  if (slots <= 0) return changed
  const players = activePlayers(t)
  for (let i = 0; i < slots; i++) {
    const match = q.king ? kingPairing(players, history, q, round)
      : draw(players, history, q.format, q.strategy, true)[0]
    if (!match) break
    if (!round) {
      round = {
        id: crypto.randomUUID(), date: roundDate(t, now), matches: [],
        sequential: true, rolling: true, format: q.format, strategy: q.strategy,
        ...(q.king ? {king:true} : {}),
      }
      t.rounds.push(round)
      q.roundId = round.id
    }
    round.matches.push(match)
    history.push(match)
    changed = true
  }
  return changed
}
