import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { createAuth } from '../src/auth.ts'
import type { State } from '../src/types.ts'

const key = 'only-used-in-this-local-test'
const guest = { admin: false, playerId: null, pending: null, requests: [] }

function setup(t: TestContext, db = new DatabaseSync(':memory:')) {
  t.after(() => db.close())
  const auth = createAuth(db, key)
  const state: State = {
    version: 1, tournaments: [],
    players: ['a', 'b'].map(id => ({ id, name: id, image: '' })),
    settings: { k: 32, iterations: 1000, single: 100, mixed: 100, double: 100 },
  }
  function visit(cookie = '', action = '', body: Record<string, unknown> = {}, service = auth) {
    const req = new IncomingMessage(new Socket())
    req.headers = { cookie, 'x-forwarded-proto': 'https' }
    req.method = action ? 'POST' : 'GET'
    const res = new ServerResponse(req)
    let data: { ok?: boolean, token?: string | null, expiresAt?: number | null, active?: boolean, error?: string,
      welcome?: { playerId: string, tournamentId?: string } } = {}
    res.end = ((value: string) => {
      data = JSON.parse(value)
      return res
    }) as ServerResponse['end']
    const session = service.identify(req, res, state)
    if (action === 'bind') service.bind(req, res, String(body.playerId))
    else if (action) assert.ok(service.handle('/api/auth/' + action, req, res, body, state, session))
    const header = res.getHeader('Set-Cookie') ?? ''
    assert.equal(typeof header, 'string', 'at most one cookie per request')
    return {
      session, status: res.statusCode, data, header: String(header),
      cookie: String(header).split(';')[0] || cookie,
    }
  }
  const admin = visit('', 'admin', { key }).cookie
  const issueLink = (playerId = 'a') => {
    const { data } = visit(admin, 'link', { playerId })
    assert.ok(data.token)
    return data.token
  }
  const invite = (playerId = 'a') => {
    const { data } = visit(admin, 'admin-link', { playerId })
    assert.ok(data.token)
    return data.token
  }
  return { db, auth, state, visit, admin, issueLink, invite }
}

test('checking an admin QR source never creates, renews or returns credentials', t => {
  const { visit, admin, invite } = setup(t)
  const verify = { key, verifyOnly:true }
  const owner = visit(admin, 'admin', verify)
  assert.deepEqual(owner.data, {ok:true})
  assert.equal(owner.header, '')
  assert.equal(visit(admin, 'admin', { ...verify, key:'invalid' }).status, 403)
  const player = visit('', 'bind', { playerId:'a' }).cookie
  for (const cookie of ['', player]) {
    assert.equal(visit(cookie, 'admin', verify).status, 403)
    assert.equal(visit(cookie).session.admin, false)
  }
  assert.equal(visit(player, 'redeem-admin', { token:invite() }).status, 200)
  assert.equal(visit(player, 'admin', verify).status, 403)
  assert.equal(visit(player).session.playerId, 'a')
  const start = Date.now()
  const invitation = visit(admin, 'admin-link', {playerId:'b'}).data
  assert.ok(invitation.expiresAt && invitation.expiresAt >= start+900000 && invitation.expiresAt <= Date.now()+900000)
})

test('guest and admin sessions use rotated cookies, support multiple admins and expire on key change', t => {
  const { db, visit, admin } = setup(t)
  const initial = visit()
  assert.deepEqual(initial.session, guest)
  assert.match(initial.header, /HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/)
  assert.equal(visit(initial.cookie).header, '')
  assert.equal(visit(initial.cookie, 'admin', { key: 'wrong' }).status, 403)
  assert.equal(visit(initial.cookie, 'resolve', { id: 'random', approve: true }).status, 403)
  assert.equal(visit(initial.cookie, 'link', { playerId: 'a' }).status, 403)
  const second = visit(initial.cookie, 'admin', { key })
  assert.notEqual(second.cookie, initial.cookie)
  assert.equal(visit(admin).session.admin, true)
  assert.equal(visit(second.cookie).session.admin, true)
  assert.deepEqual(visit(initial.cookie).session, guest)
  visit(second.cookie, 'logout')
  assert.deepEqual(visit(second.cookie).session, guest)
  assert.equal(visit(admin, '', {}, createAuth(db, key)).session.admin, true)
  assert.deepEqual(visit(admin, '', {}, createAuth(db, 'new-key')).session, guest)
})

test('a late guest cookie never takes precedence over a signed-in user', t => {
  const { visit, admin, invite } = setup(t)
  const anonymous = visit().cookie
  assert.match(anonymous, /^kicker_guest=/)
  assert.match(admin, /^kicker_session=/)
  const player = visit('', 'bind', { playerId:'a' }).cookie
  assert.equal(visit(player, 'redeem-admin', {token:invite()}).status, 200)
  for (const login of [admin,player]) {
    for (const both of [login+'; '+anonymous, anonymous+'; '+login]) {
      assert.deepEqual(visit(both).session, visit(login).session)
      assert.equal(visit(both).header, '')
    }
    // Guest identities cannot authenticate, even if they contain a login value.
    assert.deepEqual(visit(login.replace('kicker_session=', 'kicker_guest=')).session, guest)
  }
})

test('a profile link cannot silently replace an owner or a delegated admin, including when switched off', t => {
  const { visit, admin, issueLink, invite } = setup(t)
  const player = visit('', 'bind', {playerId:'a'}).cookie
  const token = issueLink('b')
  assert.equal(visit(player,'redeem-admin',{token:invite()}).status,200)
  for (const cookie of [admin,player]) {
    const before = visit(cookie).session
    const conflict = visit(cookie,'redeem',{token})
    assert.equal(conflict.status,409)
    assert.equal(conflict.header,'')
    assert.deepEqual(visit(cookie).session,before)
  }
  assert.equal(visit(player,'admin-mode',{enabled:false}).status,200)
  assert.equal(visit(player,'redeem',{token,confirmSwitch:'true'}).status,409)
  assert.equal(visit(player,'admin',{key}).status,409)
  assert.equal(visit(player).session.canAdmin,true)
  const confirmed = visit(player,'redeem',{token,confirmSwitch:true})
  assert.equal(confirmed.status,200)
  assert.deepEqual(visit(confirmed.cookie).session,{...guest,playerId:'b'})
  assert.equal(visit('', 'redeem', {token}).status,410)
  assert.equal(visit(confirmed.cookie,'admin',{key}).status,409)
  const owner = visit(confirmed.cookie,'admin',{key,confirmSwitch:true})
  assert.equal(owner.status,200)
  assert.equal(visit(owner.cookie).session.admin,true)
  assert.deepEqual(visit(confirmed.cookie).session,guest)
})

test('only the admin can view and approve claims, which replace previous player grants', t => {
  const { visit, admin, issueLink } = setup(t)
  const playerId = 'a'
  const old = visit('', 'bind', { playerId })
  const oldLink = issueLink()
  const claimant = visit('', 'claim', { playerId, note: '  Gerät 2  ' })
  assert.deepEqual(visit(claimant.cookie).session, { ...guest, pending: playerId })
  assert.equal(visit(claimant.cookie, 'claim', { playerId }).status, 409)
  assert.equal(visit(old.cookie).session.playerId, playerId)
  assert.deepEqual(visit(old.cookie).session.requests, [])
  const [request] = visit(admin).session.requests
  assert.ok(request.id)
  assert.deepEqual({ ...request }, { id: request.id, playerId, note: 'Gerät 2' })
  const approval = { id: request.id, approve: true }
  assert.equal(visit(claimant.cookie, 'resolve', approval).status, 403)
  assert.equal(visit(admin, 'resolve', approval).status, 200)
  assert.equal(visit(admin, 'resolve', approval).status, 409)
  assert.deepEqual(visit(old.cookie).session, guest)
  assert.equal(visit('', 'redeem', { token: oldLink }).status, 410)
  const approved = visit(claimant.cookie)
  assert.equal(approved.session.playerId, playerId)
  assert.notEqual(approved.cookie, claimant.cookie)
  assert.deepEqual(visit(claimant.cookie).session, guest)
  assert.equal(visit(approved.cookie).session.playerId, playerId)
  assert.deepEqual(visit(admin).session.requests, [])
})

test('claims can be cancelled or denied without affecting an active player', t => {
  const { visit, admin } = setup(t)
  const playerId = 'a'
  const old = visit('', 'bind', { playerId })
  assert.equal(visit('', 'claim', { playerId: 'unknown' }).status, 404)
  assert.equal(visit('', 'claim', { playerId, note: 'x'.repeat(161) }).status, 400)
  const first = visit('', 'claim', { playerId })
  const second = visit('', 'claim', { playerId })
  visit(first.cookie, 'cancel')
  const [{ id }] = visit(admin).session.requests
  visit(admin, 'resolve', { id, approve: false })
  assert.deepEqual(visit(first.cookie).session, guest)
  assert.deepEqual(visit(second.cookie).session, guest)
  assert.equal(visit(old.cookie).session.playerId, playerId)
})

test('single-use links supersede older links and devices without storing reusable credentials', t => {
  const { visit, issueLink, db, admin } = setup(t)
  const old = visit('', 'bind', { playerId: 'a' })
  const first = issueLink()
  const token = issueLink()
  const rows = JSON.stringify(['auth_sessions', 'auth_links'].flatMap(table => db.prepare('SELECT * FROM ' + table).all()))
  for (const secret of [token, key, old.cookie.split('=')[1], admin.split('=')[1]]) {
    assert.equal(rows.includes(secret), false)
  }
  assert.equal(visit('', 'redeem', { token: first }).status, 410)
  assert.equal(visit(old.cookie).session.playerId, 'a')
  const fresh = visit('', 'redeem', { token })
  assert.equal(fresh.status, 200)
  assert.deepEqual(visit(old.cookie).session, guest)
  assert.equal(visit('', 'redeem', { token }).status, 410)
  assert.equal(visit(fresh.cookie).session.playerId, 'a')
})

test('deleted profiles lose all grants, pending requests and outstanding links', t => {
  const { state, auth, visit, admin, issueLink } = setup(t)
  const owner = visit('', 'bind', { playerId: 'a' })
  const other = visit('', 'bind', { playerId: 'b' })
  const claimant = visit('', 'claim', { playerId: 'a' })
  const token = issueLink()
  const player = state.players.shift()!
  auth.prune(state)
  state.players.push(player)
  assert.deepEqual(visit(owner.cookie).session, guest)
  assert.deepEqual(visit(claimant.cookie).session, guest)
  assert.deepEqual(visit(admin).session.requests, [])
  assert.equal(visit('', 'redeem', { token }).status, 410)
  assert.equal(visit(other.cookie).session.playerId, 'b')
})

test('ordinary recovery links, pending requests and admin sessions expire after 24 hours, players after 30 days', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { visit, admin, issueLink, state } = setup(t)
  state.players.push({ id: 'c', name: 'C', image: '' })
  const valid = issueLink('c')
  const owner = visit('', 'bind', { playerId: 'a' })
  const claimant = visit('', 'claim', { playerId: 'b' })
  const token = issueLink()
  t.mock.timers.tick(86_400_000 - 1)
  assert.equal(visit('', 'redeem', { token: valid }).status, 200)
  assert.equal(visit(admin).session.admin, true)
  t.mock.timers.tick(1)
  assert.equal(visit('', 'redeem', { token }).status, 410)
  assert.deepEqual(visit(admin).session, guest)
  assert.deepEqual(visit(claimant.cookie).session, guest)
  assert.equal(visit(owner.cookie).session.playerId, 'a')
  t.mock.timers.tick(30 * 86_400_000)
  assert.deepEqual(visit(owner.cookie).session, guest)
})

test('upgrading preserves existing one-time links without making them redisplayable', t => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE auth_links (playerId TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL)')
  const token = 'pre-upgrade-link'
  db.prepare('INSERT INTO auth_links VALUES (?, ?, ?)')
    .run('a', createHash('sha256').update(token).digest('hex'), Date.now() + 60_000)
  const { visit, admin } = setup(t, db)
  assert.deepEqual(visit(admin, 'show-link', { playerId: 'a' }).data, { token: null, expiresAt: null })
  assert.equal(visit('', 'redeem', { token }).status, 200)
  assert.equal(visit('', 'redeem', { token }).status, 410)
  const code = visit(admin, 'link', { playerId: 'a', lifetime: 'forever' }).data
  assert.ok(code.token)
  assert.deepEqual(visit(admin, 'show-link', { playerId: 'a' }, createAuth(db, key)).data, code)
})

test('only active admins manage reusable links and the status view never reveals the code', t => {
  const { visit, admin, invite, state, db } = setup(t)
  const delegate = visit('', 'bind', { playerId: 'a' }).cookie
  const player = visit('', 'bind', { playerId: 'b' }).cookie
  visit(delegate, 'redeem-admin', { token: invite() })
  const target = { playerId: 'b' }
  const status = { ...target, statusOnly: true }
  assert.deepEqual(visit(admin, 'show-link', status).data, { active: false, expiresAt: null })
  const code = visit(delegate, 'link', { ...target, lifetime: 'forever' }).data
  assert.ok(code.token)
  assert.equal(code.expiresAt, null)
  assert.deepEqual(visit(admin, 'show-link', status).data, { active: true, expiresAt: null })
  assert.deepEqual(visit(admin, 'show-link', target).data, code)
  assert.deepEqual(visit(delegate, 'show-link', target).data, code)
  assert.equal(visit(admin, 'show-link', { ...target, statusOnly: 'true' }).status, 400)
  for (const lifetime of ['15m', 24, null]) {
    assert.equal(visit(admin, 'link', { ...target, lifetime }).status, 400)
  }
  visit(delegate, 'admin-mode', { enabled: false })
  for (const action of ['link', 'show-link', 'revoke-link']) {
    assert.equal(visit(admin, action, { playerId: 'absent' }).status, 404)
    for (const cookie of ['', player, delegate]) {
      assert.equal(visit(cookie, action, { ...target, lifetime: '24h' }).status, 403)
    }
  }
  const sessions = [admin, delegate, player, ''].map(cookie => visit(cookie).session)
  const stored = JSON.stringify([state, sessions, db.prepare('SELECT * FROM auth_links').all()])
  assert.ok(!stored.includes(code.token) && !stored.includes(key))
  assert.deepEqual(visit(admin, 'show-link', target).data, code)
  visit(delegate, 'admin-mode', { enabled: true })
  assert.equal(visit(delegate, 'revoke-link', target).status, 200)
  assert.deepEqual(visit(admin, 'show-link', target).data, { token: null, expiresAt: null })
  assert.equal(visit('', 'redeem', code).status, 410)
  assert.equal(visit(player).session.playerId, 'b')
})

test('24-hour links are reusable until their original expiry, without extending on display or login', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { visit, admin, db } = setup(t)
  const playerId = 'a'
  const code = visit(admin, 'link', { playerId, lifetime: '24h' }).data
  assert.ok(code.token)
  assert.equal(code.expiresAt, Date.now() + 86_400_000)
  const first = visit('', 'redeem', code)
  assert.equal(first.status, 200)
  t.mock.timers.tick(86_400_000 - 1)
  const restarted = createAuth(db, key)
  assert.deepEqual(visit(admin, 'show-link', { playerId }, restarted).data, code)
  const next = visit('', 'redeem', code, restarted)
  assert.equal(next.status, 200)
  assert.deepEqual(visit(first.cookie).session, guest)
  t.mock.timers.tick(1)
  assert.equal(visit('', 'redeem', code).status, 410)
  const owner = visit('', 'admin', { key }).cookie
  assert.deepEqual(visit(owner, 'show-link', { playerId }).data, { token: null, expiresAt: null })
  assert.equal(visit(next.cookie).session.playerId, playerId)
})

function cup(id: string, players = ['a', 'b']): State['tournaments'][number] {
  return { id, name: id, date: '2026-03-01', kind: 'day', finished: false, players, rounds: [] }
}

test('only an opted-in personal QR scan welcomes a player, even if already signed in', t => {
  const { visit, admin, issueLink, invite, state } = setup(t)
  const playerId = 'a'
  state.tournaments = [{ ...cup('past'), finished: true }, cup('others', ['b'])]
  const login = visit('', 'redeem', { token: issueLink(), welcome: true })
  assert.deepEqual(login.data, { ok: true })
  assert.deepEqual(visit(login.cookie, 'redeem-admin', { token: invite(), welcome: true }).data, { ok: true })
  const code = visit(admin, 'link', { playerId, lifetime: '24h' }).data
  for (const welcome of [undefined, false, 'true']) {
    assert.deepEqual(visit(login.cookie, 'redeem', { ...code, welcome }).data, { ok: true })
  }
  const scan = () => visit(login.cookie, 'redeem', { ...code, welcome: true })
  const first = scan()
  assert.deepEqual(first.data, { ok: true, welcome: { playerId } })
  assert.equal(first.header, '')
  assert.equal(visit(login.cookie).session.canAdmin, true)
  assert.deepEqual(scan().data, { ok: true })
  state.tournaments[1].players.push(playerId)
  assert.deepEqual(scan().data, { ok: true })
  state.tournaments[1].players.pop()
  assert.deepEqual(scan().data, { ok: true })
})

test('QR welcomes wait for a successful login and occur once per player across devices, restarts and new links', t => {
  const { visit, admin, state, db } = setup(t)
  const playerId = 'a'
  state.tournaments = [cup('demo-cup'), cup('first'), cup('second')]
  const issue = (playerId: string) => ({ ...visit(admin, 'link', { playerId, lifetime: 'forever' }).data, welcome: true })
  const code = issue(playerId)
  const other = visit('', 'bind', { playerId: 'b' }).cookie
  const conflict = visit(other, 'redeem', code)
  assert.equal(conflict.status, 409)
  assert.equal(conflict.data.welcome, undefined)
  const first = visit(other, 'redeem', { ...code, confirmSwitch: true })
  assert.deepEqual(first.data, { ok: true, welcome: { playerId, tournamentId: 'first' } })
  assert.deepEqual(visit(first.cookie, 'redeem', code).data, { ok: true })
  const replacement = issue(playerId)
  const restarted = createAuth(db, key)
  const device = visit('', 'redeem', replacement, restarted)
  assert.deepEqual(device.data, { ok: true })
  assert.deepEqual(visit('', 'redeem', issue('b')).data.welcome, { playerId: 'b', tournamentId: 'first' })
  state.tournaments.push(cup('next'))
  assert.deepEqual(visit(device.cookie, 'redeem', replacement, restarted).data, { ok: true })
  for (const tournament of state.tournaments) tournament.finished = true
  assert.deepEqual(visit(device.cookie, 'redeem', replacement, restarted).data, { ok: true })
})

test('only deleting the player resets the QR welcome', t => {
  const { visit, admin, state, auth } = setup(t)
  const playerId = 'a'
  const freshScan = () => visit('', 'redeem', {
    ...visit(admin, 'link', { playerId, lifetime: 'forever' }).data, welcome: true,
  }).data
  const tournament = cup('demo-cup')
  state.tournaments = [tournament]
  const expected = { ok: true, welcome: { playerId, tournamentId: tournament.id } }
  assert.deepEqual(freshScan(), expected)
  auth.prune({ ...state, tournaments: [cup(tournament.id, ['b'])] })
  assert.deepEqual(freshScan(), { ok: true })
  auth.prune({ ...state, tournaments: [] })
  assert.deepEqual(freshScan(), { ok: true })
  auth.prune({ ...state, players: [] })
  assert.deepEqual(freshScan(), expected)
})

test('rescanning preserves the same player session and grants, switching requires consent and grants never transfer', t => {
  const { visit, admin, invite } = setup(t)
  const playerId = 'a'
  const code = visit(admin, 'link', { playerId, lifetime: 'forever' }).data
  const player = visit('', 'redeem', code).cookie
  const other = visit('', 'bind', { playerId: 'b' }).cookie
  const inviteToken = invite()
  assert.equal(visit(player, 'redeem', code).header, '')
  assert.equal(visit(player, 'redeem-admin', { token: inviteToken }).status, 200)
  for (const enabled of [true, false]) {
    visit(player, 'admin-mode', { enabled })
    const scan = visit(player, 'redeem', code)
    assert.equal(scan.status, 200)
    assert.equal(scan.header, '')
    assert.deepEqual(visit(player).session, { ...guest, playerId, canAdmin: true, admin: enabled })
  }
  for (const cookie of [admin, other]) {
    const before = visit(cookie).session
    assert.equal(visit(cookie, 'redeem', code).status, 409)
    assert.equal(visit(cookie, 'redeem', { ...code, confirmSwitch: 'true' }).status, 409)
    assert.deepEqual(visit(cookie).session, before)
  }
  const pending = invite()
  const switched = visit(other, 'redeem', { ...code, confirmSwitch: true })
  assert.equal(switched.status, 200)
  assert.deepEqual(visit(switched.cookie).session, { ...guest, playerId })
  assert.equal(visit(switched.cookie, 'redeem-admin', { token: pending }).status, 410)
  assert.deepEqual(visit(player).session, guest)
  assert.deepEqual(visit(other).session, guest)
})

test('permanent links survive logout, profile approval and long absences but not replacement, deletion or a key reset', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { visit, admin, issueLink, db, auth, state } = setup(t)
  const playerId = 'a'
  const create = () => visit(admin, 'link', { playerId, lifetime: 'forever' }).data
  const first = create()
  const recovery = issueLink()
  assert.equal(visit('', 'redeem', first).status, 410)
  const previous = create()
  assert.equal(visit('', 'redeem', { token: recovery }).status, 410)
  const current = create()
  assert.notEqual(current.token, previous.token)
  assert.equal(visit('', 'redeem', previous).status, 410)
  const player = visit('', 'redeem', current).cookie
  const claim = visit('', 'claim', { playerId }).cookie
  const [{ id }] = visit(admin).session.requests
  assert.equal(visit(admin, 'resolve', { id, approve: true }).status, 200)
  assert.deepEqual(visit(player).session, guest)
  const approved = visit(claim)
  assert.equal(approved.session.playerId, playerId)
  visit(approved.cookie, 'logout')
  t.mock.timers.tick(365 * 86_400_000)
  const restarted = createAuth(db, key)
  const next = visit('', 'redeem', current, restarted)
  assert.equal(next.status, 200)
  auth.prune({ ...state, players: [] })
  assert.equal(visit('', 'redeem', current).status, 410)
  const owner = visit('', 'admin', { key }).cookie
  const code = visit(owner, 'link', { playerId, lifetime: 'forever' }).data
  assert.equal(visit('', 'redeem', code, createAuth(db, 'new-key')).status, 410)
  assert.equal(visit('', 'redeem', code, createAuth(db, key)).status, 410)
})

test('only the confirmed matching player can redeem a private single-use admin invitation', t => {
  const { db, admin, visit, invite } = setup(t)
  const playerId = 'a'
  const player = visit('', 'bind', { playerId }).cookie
  const other = visit('', 'bind', { playerId: 'b' }).cookie
  const pending = visit('', 'claim', { playerId }).cookie
  const previous = invite()
  const token = invite()
  assert.equal(visit(player, 'redeem-admin', { token: previous }).status, 410)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM auth_admin_links').all()).includes(token), false)
  const pendingUntil = db.prepare('SELECT expires FROM auth_admin_links WHERE playerId = ?').get(playerId)!.expires
  assert.deepEqual(visit(admin).session.adminAccess, [{ playerId, active: false, pending: true, pendingUntil }])
  for (const cookie of ['', other, admin, pending]) {
    const rejected = visit(cookie, 'redeem-admin', { token })
    assert.equal(rejected.status, 403)
    assert.match(rejected.data.error!, /Spielerprofil/)
  }
  assert.equal(visit(other).session.adminAccess, undefined)
  const row = db.prepare("SELECT sid, role, expires FROM auth_sessions WHERE role = 'player' AND playerId = 'a'")
  const original = row.get()
  const accepted = visit(player, 'redeem-admin', { token })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.header, '')
  assert.deepEqual(row.get(), original)
  assert.equal(visit(player, 'redeem-admin', { token }).status, 410)
  const active = visit(player).session
  assert.equal(active.admin, true)
  assert.equal(active.canAdmin, true)
  assert.equal(active.playerId, playerId)
  assert.equal(active.adminAccess, undefined)
  assert.equal(active.requests[0].playerId, playerId)
  assert.deepEqual(visit(admin).session.adminAccess, [{ playerId, active: true, pending: false }])
})

test('a delegated player can switch modes but only the owner can issue and revoke access', t => {
  const { db, admin, visit, invite } = setup(t)
  const playerId = 'a'
  const player = visit('', 'bind', { playerId }).cookie
  const ordinary = visit('', 'bind', { playerId: 'b' }).cookie
  for (const cookie of [admin, ordinary, '']) {
    assert.equal(visit(cookie, 'admin-mode', { enabled: true }).status, 403)
  }
  assert.equal(visit(player, 'redeem-admin', { token: invite() }).status, 200)
  for (const cookie of [player, ordinary, '']) {
    assert.equal(visit(cookie, 'admin-link', { playerId: 'b' }).status, 403)
    assert.equal(visit(cookie, 'revoke-admin', { playerId }).status, 403)
  }
  assert.equal(visit(player, 'admin-mode', { enabled: 'false' }).status, 400)
  assert.equal(visit(player, 'admin-mode', { enabled: false }).header, '')
  const restarted = createAuth(db, key)
  assert.deepEqual(visit(player, '', {}, restarted).session, { ...guest, playerId, canAdmin: true })
  assert.equal(visit(player, 'link', { playerId: 'b' }).status, 403)
  const {token,expiresAt} = visit(admin,'admin-link',{playerId}).data
  assert.ok(token && expiresAt)
  assert.deepEqual(visit(admin).session.adminAccess, [{ playerId, active: true, pending: true, pendingUntil:expiresAt }])
  assert.equal(visit(player, 'admin-mode', { enabled: true }).status, 200)
  assert.equal(visit(player, '', {}, createAuth(db, key)).session.admin, true)
  assert.equal(visit(admin, 'revoke-admin', { playerId }).status, 200)
  assert.deepEqual(visit(player).session, { ...guest, playerId })
  assert.equal(visit(player, 'admin-mode', { enabled: true }).status, 403)
  assert.equal(visit(player, 'redeem-admin', { token }).status, 410)
  assert.equal(visit(admin).session.adminAccess, undefined)
})

test('admin invitations expire in 15 minutes and changing the owner key invalidates links and grants', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { db, admin, visit, invite } = setup(t)
  const player = visit('', 'bind', { playerId: 'a' }).cookie
  const token = invite()
  t.mock.timers.tick(15 * 60_000)
  assert.equal(visit(player, 'redeem-admin', { token }).status, 410)
  assert.equal(visit(admin).session.adminAccess, undefined)
  visit(player, 'redeem-admin', { token: invite() })
  const pending = invite()
  const changed = createAuth(db, 'changed-owner-key')
  assert.deepEqual(visit(player, '', {}, changed).session, { ...guest, playerId: 'a' })
  assert.equal(visit(player, 'redeem-admin', { token: pending }, changed).status, 410)
  assert.equal(visit(player, '', {}, createAuth(db, key)).session.canAdmin, undefined)
  visit(player, 'redeem-admin', { token: invite() })
  t.mock.timers.tick(30 * 86_400_000)
  assert.deepEqual(visit(player).session, guest)
})

test('profile recovery, accepted claims, logout and deletion invalidate delegated rights and pending links', t => {
  const { admin, auth, state, visit, invite, issueLink } = setup(t)
  const playerId = 'a'
  const first = visit('', 'bind', { playerId }).cookie
  visit(first, 'redeem-admin', { token: invite() })
  const obsolete = invite()
  const recovered = visit('', 'redeem', { token: issueLink() }).cookie
  assert.deepEqual(visit(first).session, guest)
  assert.deepEqual(visit(recovered).session, { ...guest, playerId })
  assert.equal(visit(recovered, 'redeem-admin', { token: obsolete }).status, 410)
  visit(recovered, 'redeem-admin', { token: invite() })
  const claim = visit('', 'claim', { playerId }).cookie
  const [{ id }] = visit(admin).session.requests
  visit(admin, 'resolve', { id, approve: true })
  assert.deepEqual(visit(recovered).session, guest)
  const replacement = visit(claim)
  assert.deepEqual(replacement.session, { ...guest, playerId })
  visit(replacement.cookie, 'redeem-admin', { token: invite() })
  visit(replacement.cookie, 'logout')
  assert.equal(visit(admin).session.adminAccess, undefined)
  const current = visit('', 'bind', { playerId }).cookie
  visit(current, 'redeem-admin', { token: invite() })
  invite()
  auth.prune({ ...state, players: [] })
  assert.deepEqual(visit(current).session, guest)
  assert.equal(visit(admin).session.adminAccess, undefined)
})

test('delegated recovery links and approvals cannot transfer a pending admin invitation', t => {
  const { admin, visit, invite } = setup(t)
  const delegate = visit('', 'bind', { playerId: 'a' }).cookie
  visit(delegate, 'redeem-admin', { token: invite('a') })
  const playerId = 'b'
  const recovery = visit(delegate, 'link', { playerId }).data.token
  const first = invite(playerId)
  const player = visit('', 'redeem', { token: recovery }).cookie
  assert.equal(visit(player).session.playerId, playerId)
  assert.equal(visit(player, 'redeem-admin', { token: first }).status, 410)
  visit(player, 'logout')
  const pending = visit('', 'claim', { playerId }).cookie
  const second = invite(playerId)
  const [{ id }] = visit(delegate).session.requests
  assert.equal(visit(delegate, 'resolve', { id, approve: true }).status, 200)
  const approved = visit(pending).cookie
  assert.equal(visit(approved, 'redeem-admin', { token: second }).status, 410)
  visit(approved, 'logout')
  // The owner can invite a player before personally confirming the first device.
  const third = invite(playerId)
  const direct = visit('', 'claim', { playerId }).cookie
  visit(admin, 'resolve', { id: visit(admin).session.requests[0].id, approve: true })
  assert.equal(visit(direct, 'redeem-admin', { token: third }).status, 200)
})

test('only the main admin can manage the reusable owner QR and status never issues a secret', t => {
  const { db, visit, admin, invite, state } = setup(t)
  const delegate = visit('', 'bind', { playerId: 'a' }).cookie
  const player = visit('', 'bind', { playerId: 'b' }).cookie
  assert.equal(visit(delegate, 'redeem-admin', { token: invite() }).status, 200)
  const status = { statusOnly: true }
  assert.deepEqual(visit(admin, 'owner-qr', status).data, { id: null, fromQr: false })
  const rows = () => db.prepare('SELECT * FROM auth_owner_qr').all()
  assert.equal(rows().length, 0)
  const code = visit(admin, 'owner-qr').data
  assert.ok('id' in code && typeof code.id === 'string' && code.id && code.token)
  const { id, token } = code
  assert.deepEqual(code, { id, token, fromQr: false })
  assert.deepEqual(visit(admin, 'owner-qr', status).data, { id, fromQr: false })
  for (const cookie of ['', player, delegate]) {
    assert.equal(visit(cookie, 'owner-qr').status, 403)
    assert.equal(visit(cookie, 'owner-qr', status).status, 403)
    assert.equal(visit(cookie, 'revoke-owner-qr', { id }).status, 403)
  }
  assert.equal(visit('', 'admin', { key: token }).status, 403)
  assert.equal(visit('', 'redeem-owner-qr', { token: key }).status, 410)
  assert.equal(visit(player, 'redeem-owner-qr', { token }).status, 409)
  assert.equal(visit(player, 'redeem-owner-qr', { token, confirmSwitch: 'true' }).status, 409)
  assert.equal(visit(player).session.playerId, 'b')
  const scan = visit(player, 'redeem-owner-qr', { token, confirmSwitch: true })
  assert.equal(scan.status, 200)
  assert.deepEqual(visit(player).session, guest)
  assert.equal(visit(scan.cookie).session.admin, true)
  assert.equal(visit(scan.cookie).session.playerId, null)
  assert.deepEqual(visit(scan.cookie, 'owner-qr', status).data, { id, fromQr: true })
  assert.equal(rows().length, 1)
  const sessions = ['', admin, delegate, scan.cookie].map(cookie => visit(cookie).session)
  const stored = JSON.stringify([state, sessions, rows(), scan.data])
  assert.ok(!stored.includes(token) && !stored.includes(key))
})

test('owner QR survives restart and rescans, revocation signs out only QR logins and key changes invalidate links', t => {
  const { db, visit, admin } = setup(t)
  const code = visit(admin, 'owner-qr').data
  assert.ok('id' in code && code.id && code.token)
  const { id, token } = code
  const first = visit('', 'redeem-owner-qr', { token })
  assert.equal(first.status, 200)
  assert.equal(visit(admin, 'redeem-owner-qr', { token }).cookie, admin)
  const restarted = createAuth(db, key)
  assert.deepEqual(visit(admin, 'owner-qr', {}, restarted).data, code)
  assert.deepEqual(visit(first.cookie, 'owner-qr', {}, restarted).data, { ...code, fromQr: true })
  const second = visit('', 'redeem-owner-qr', { token }, restarted)
  assert.equal(second.status, 200)
  const rescan = visit(second.cookie, 'redeem-owner-qr', { token }, restarted)
  assert.equal(rescan.status, 200)
  assert.equal(visit(rescan.cookie).session.admin, true)
  assert.equal(visit(first.cookie, 'revoke-owner-qr', { id }).status, 200)
  for (const cookie of [first.cookie, second.cookie, rescan.cookie]) assert.deepEqual(visit(cookie).session, guest)
  assert.equal(visit('', 'redeem-owner-qr', { token }).status, 410)
  assert.equal(visit(admin).session.admin, true)
  assert.deepEqual(visit(admin, 'owner-qr', { statusOnly: true }).data, { id: null, fromQr: false })
  assert.equal(visit('', 'admin', { key }).status, 200)
  const next = visit(admin, 'owner-qr').data.token
  assert.ok(next && next !== token)
  assert.equal(visit(admin, 'revoke-owner-qr', { id }).status, 409)
  const login = visit('', 'redeem-owner-qr', { token: next })
  assert.equal(login.status, 200)
  const changed = createAuth(db, 'changed-key')
  assert.deepEqual(visit(login.cookie, '', {}, changed).session, guest)
  assert.equal(visit('', 'redeem-owner-qr', { token: next }, changed).status, 410)
  assert.equal(visit('', 'admin', { key: 'changed-key' }, changed).status, 200)
})
