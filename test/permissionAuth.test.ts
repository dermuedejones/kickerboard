import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { createAuth } from '../src/auth.ts'
import { permissionKeys } from '../src/permissions.ts'
import { seed } from '../src/seed.ts'

function setup(t:TestContext) {
  const key = crypto.randomUUID()
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let auth = createAuth(db,key)
  const state = seed()
  const [a,b] = state.players.map(p=>p.id)
  function device() {
    let cookie = ''
    return (action='', body:Record<string,unknown>={}, expected=200) => {
      const req = new IncomingMessage(new Socket())
      req.headers = {cookie}
      req.method = action ? 'POST' : 'GET'
      const res = new ServerResponse(req)
      let data:{token?:string} = {}
      res.end = ((value:string)=>{
        data = JSON.parse(value)
        return res
      }) as ServerResponse['end']
      const session = auth.identify(req,res,state)
      if (action) assert.ok(auth.handle('/api/auth/'+action,req,res,body,state,session))
      assert.equal(res.statusCode,expected,action+' '+JSON.stringify(data))
      cookie = String(res.getHeader('Set-Cookie') || '').split(';')[0] || cookie
      return {session,token:data.token}
    }
  }
  const owner = device()
  owner('admin',{key})
  const signIn = (playerId:string) => {
    const user = device()
    user('redeem',{token:owner('link',{playerId}).token})
    return user
  }
  return {a,b,owner,device,signIn,state,prune:()=>auth.prune(state),
    restart:(newKey=key)=>{auth=createAuth(db,newKey)}}
}

test('permission updates are profile-specific, private, immediate and independent of public state',t=>{
  const {a,b,owner,signIn,state,device}=setup(t)
  const before=structuredClone(state)
  const player=signIn(a), other=signIn(b), guest=device()
  const permissions=['printRankings','scoreGames']
  owner('permissions',{playerId:a,permissions:[...permissions].reverse(),previous:[]})
  assert.deepEqual(owner().session.permissionGrants,[{playerId:a,permissions}])
  assert.deepEqual(player().session.permissions,permissions)
  assert.equal(player().session.admin,false)
  assert.equal(player().session.canAdmin,undefined)
  for (const request of [player,other,guest]) {
    assert.equal(request().session.permissionGrants,undefined)
    if (request!==player) assert.equal(request().session.permissions,undefined)
    request('permissions',{playerId:a,permissions:[],previous:permissions},403)
  }
  assert.deepEqual(state,before)
  owner('permissions',{playerId:a,permissions:[],previous:[...permissions].reverse()})
  assert.equal(owner().session.permissionGrants,undefined)
  assert.equal(player().session.permissions,undefined)
  assert.equal(player().session.playerId,a)
})

test('only active admins manage other profiles, full admin invitations remain owner-only',t=>{
  const {a,b,owner,signIn}=setup(t)
  const helper=signIn(a), recipient=signIn(b)
  const update={playerId:b,permissions:['printSheets'],previous:[]}
  owner('permissions',{...update,playerId:a})
  helper('redeem-admin',{token:owner('admin-link',{playerId:a}).token})
  helper('permissions',{playerId:a,permissions:[],previous:['printSheets']},403)
  helper('admin-link',{playerId:b},403)
  helper('permissions',update)
  assert.deepEqual(recipient().session.permissions,update.permissions)
  assert.deepEqual(helper().session.permissionGrants,owner().session.permissionGrants)
  helper('admin-mode',{enabled:false})
  helper('permissions',{playerId:b,previous:['printSheets'],permissions:[]},403)
  assert.equal(helper().session.permissionGrants,undefined)
  assert.deepEqual(helper().session.permissions,['printSheets'])
  assert.deepEqual(recipient().session.permissions,['printSheets'])
})

test('unknown, duplicate, malformed and stale grants are rejected without overwriting newer changes',t=>{
  const {a,owner,signIn}=setup(t)
  const player=signIn(a)
  const update={playerId:a,permissions:[...permissionKeys],previous:[]}
  owner('permissions',{...update,playerId:'absent'},404)
  owner('permissions',{...update,admin:true},400)
  for (const bad of [undefined,null,1,'scoreGames',{},[true],['admin'],['scoreGames','scoreGames']]) {
    owner('permissions',{...update,permissions:bad},400)
    owner('permissions',{...update,previous:bad},400)
  }
  owner('permissions',update)
  owner('permissions',{...update,permissions:[]},409)
  // All certificates include the player's own. Treat both encodings as
  // equivalent on writes and when comparing a pre-existing grant.
  assert.deepEqual(player().session.permissions,permissionKeys.filter(k=>k!=='printOwnCertificate'))
  owner('permissions',{...update,previous:permissionKeys,permissions:[]})
  owner('permissions',{...update,previous:permissionKeys},409)
  assert.equal(player().session.permissions,undefined)
})

test('profile grants survive sign-in, recovery and restart, not deletion or changing the admin key',t=>{
  const {a,b,owner,device,state,prune,restart}=setup(t)
  const player=device(), next=device(), pending=device()
  const permissions=['printOwnCertificate']
  const token=owner('link',{playerId:a,lifetime:'forever'}).token
  owner('permissions',{playerId:a,permissions,previous:[]})
  owner('permissions',{playerId:b,permissions,previous:[]})
  player('redeem',{token})
  restart()
  assert.deepEqual(player().session.permissions,permissions)
  next('redeem',{token})
  assert.equal(player().session.permissions,undefined)
  assert.deepEqual(next().session.permissions,permissions)
  next('logout')
  pending('claim',{playerId:a})
  assert.equal(pending().session.permissions,undefined)
  owner('resolve',{id:owner().session.requests[0].id,approve:true})
  assert.deepEqual(pending().session.permissions,permissions)
  const removed=state.players.find(p=>p.id===b)!
  state.players=state.players.filter(p=>p!==removed)
  prune()
  state.players.push(removed)
  assert.deepEqual(owner().session.permissionGrants,[{playerId:a,permissions}])
  restart(crypto.randomUUID())
  assert.equal(pending().session.playerId,a)
  assert.equal(pending().session.permissions,undefined)
})
