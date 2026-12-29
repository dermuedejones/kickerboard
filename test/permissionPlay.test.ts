import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import type { Permission } from '../src/permissions.ts'
import { canInsertGame } from '../src/policy.ts'
import { canScore } from '../src/scoreAccess.ts'
import { queued } from '../src/schedule.ts'
import type { Match, State, Tournament } from '../src/types.ts'

const tournamentId='cup'
const playerId='helper'
const date='2026-12-29'
const order=(state:State)=>queued(state.tournaments[0]).map(m=>m.id)

async function setup(t:TestContext,member=true) {
  const adminKey=crypto.randomUUID()
  const server=createServer({database:':memory:',demo:false,adminKey})
  t.after(()=>{server.close()})
  function device() {
    let cookie=''
    return async (path:string,method='GET',body?:unknown,expected=200)=>{
      const req=new IncomingMessage(new Socket())
      req.url='/api/'+path
      req.method=method
      req.headers={cookie,'content-type':'application/json'}
      if (body) req.push(Buffer.from(JSON.stringify(body)))
      req.push(null)
      const res=new ServerResponse(req)
      const reply=await new Promise<string>(resolve=>{
        res.end=((value:string)=>{resolve(value);return res}) as typeof res.end
        server.emit('request',req,res)
      })
      assert.equal(res.statusCode,expected,method+' '+path+' '+reply)
      cookie=String(res.getHeader('Set-Cookie') || '').split(';')[0] || cookie
      return JSON.parse(reply)
    }
  }
  const admin=device(), player=device()
  await admin('auth/admin','POST',{key:adminKey})
  const data:State=await admin('state')
  data.players=[...'abcd',playerId].map(id=>({id,name:id,image:''}))
  const cup:Tournament={id:tournamentId,name:'Cup',kind:'day',date,finished:false,
    players:member?data.players.map(p=>p.id):[...'abcd'], paused:['c'], rounds:[{
      id:'round',date,sequential:true,matches:[
        {id:'postponed',a:['c'],b:['d'],score:null},
        {id:'active',a:['a'],b:['b'],score:null},
        {id:'other',a:['a'],b:['d'],score:null},
        {id:'cancelled',a:['a'],b:['b'],score:null,skipped:true,cancelled:true},
      ],
    }]}
  data.tournaments=[cup]
  const state:State=await admin('state','PUT',data)
  const {token}=await admin('auth/link','POST',{playerId})
  await player('auth/redeem','POST',{token})
  let previous:Permission[]=[]
  async function grant(...permissions:Permission[]) {
    await admin('auth/permissions','POST',{playerId,permissions,previous})
    previous=permissions
    return (await player('session')).session
  }
  const patch=(match:Match,score:Match['score'],expected:number,options={})=>
    player('score','PATCH',{tournamentId,match,score,...options},expected)
  const insert=(version:number,expected:number)=>player('extra-game','POST',{tournamentId,version,a:['b'],b:['d']},expected)
  const resume=(expected:number)=>player('player/resume','POST',{tournamentId,playerId:'c'},expected)
  const [postponed,active,other,cancelled]=cup.rounds[0].matches
  return {admin,player,grant,state,cup,patch,insert,resume,postponed,active,other,cancelled}
}

test('score helpers enter initial scores and count live goals without changing previous or inactive results', async t=>{
  const {player,cup,grant,patch,active,postponed,cancelled,other,insert,resume,state}=await setup(t)
  const access=await grant('scoreGames')
  assert.ok(canScore(cup,active,access))
  assert.ok(!canScore(cup,postponed,access))
  assert.ok(!canScore(cup,cancelled,access))
  await resume(403)
  await insert(state.version,403)
  await patch(postponed,[5,0],400)
  await patch(postponed,[5,0],403,{lateEntry:true})
  await patch(cancelled,[5,4],403,{lateEntry:true,roundEnded:false})
  const saved:State=await patch(other,[5,1],200)
  const played=saved.tournaments[0].rounds[0].matches[2]
  assert.ok(!canScore(cup,played,access))
  await patch(played,[4,5],403)
  await patch(played,null,403)
  let live=await player('live/cup')
  const count=(expected=200)=>player('live/cup','POST',{matchId:active.id,revision:live.revision,action:'a'},expected)
  live=await count()
  assert.ok(!canScore(cup,active,await grant()))
  await count(403)
  await patch(active,[5,0],403,{liveRevision:live.revision})
  await grant('scoreGames')
  for (let i=0;i<4;i++) live=await count()
  const done:State=await patch(active,[5,0],200,{liveRevision:live.revision})
  assert.deepEqual(done.tournaments[0].rounds[0].matches[1].score,[5,0])
})

test('a personal insertion grant is independent of tournament opt-in and does not allow scoring for other players',async t=>{
  const {cup,player,grant,state,insert,resume,patch}=await setup(t)
  const before=await grant('printSheets')
  assert.ok(!canInsertGame(cup,before))
  await insert(state.version,403)
  assert.ok(canInsertGame(cup,await grant('insertGames')))
  const next:State=await insert(state.version,200)
  const game=next.tournaments[0].extraGames![0]
  assert.equal(order(next)[0],game.id)
  await patch(game,[0,5],403)
  await resume(403)
  await player('round','POST',{tournamentId,version:next.version,action:'end'},403)
  const revoked=await grant()
  assert.ok(!canInsertGame(cup,revoked))
  assert.ok(canInsertGame({...cup,playerExtraGames:true},revoked))
  await insert(next.version,403)
})

test('a player may reactivate others without insertion rights and preserve the current live game',async t=>{
  const {admin,player,grant,state,insert,resume,patch,active}=await setup(t)
  await grant('resumePlayers')
  await insert(state.version,403)
  await patch(active,[5,0],403)
  const {matchId,revision}=await admin('live/cup')
  const live=await admin('live/cup','POST',{matchId,revision,action:'b'})
  const updated:State=await resume(200)
  assert.deepEqual(updated.tournaments[0].paused,[])
  assert.deepEqual(order(updated),['active','postponed','other'])
  assert.deepEqual(await player('live/cup'),live)
  await grant()
  await resume(403)
})

test('even combined gameplay permissions do not authorize actions outside a member’s tournaments or admin operations',async t=>{
  const {cup,player,grant,state,insert,resume,patch,active}=await setup(t,false)
  const access=await grant('scoreGames','insertGames','resumePlayers')
  assert.ok(!canScore(cup,active,access))
  assert.ok(!canInsertGame(cup,access))
  await insert(state.version,403)
  await resume(403)
  await patch(active,[5,2],403)
  const {matchId,revision}=await player('live/cup')
  await player('live/cup','POST',{matchId,revision,action:'b'},403)
  await player('state','PUT',state,403)
  await player('tournament/delete','POST',{tournamentId,version:state.version},403)
  assert.deepEqual(await player('state'),state)
})
