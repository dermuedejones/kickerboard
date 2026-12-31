import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { queueDefaults } from '../src/schedule.ts'
import type { Match, State } from '../src/types.ts'

type Counter = {matchId:string|null, lineup:[string[],string[]]|null, revision:number, goals:string[]}
const tournamentId='demo-cup'
const path='live/'+tournamentId

function device(base:string) {
  let cookie=''
  async function request(url:string,method='GET',body?:unknown) {
    const response=await fetch(base+'/api/'+url,{
      method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body),
    })
    const fresh=response.headers.get('set-cookie')
    if(fresh) cookie=fresh.split(';')[0]
    return response
  }
  async function json<T>(url:string,method='GET',body?:unknown):Promise<T> {
    const res=await request(url,method,body)
    const result=await res.json()
    assert.equal(res.status,200,JSON.stringify(result))
    return result
  }
  const read=()=>json<Counter>(path)
  const state=()=>json<State>('state')
  const save=(value:State)=>json<State>('state','PUT',value)
  const goal=({revision,matchId}:Counter,action:string)=>request(path,'POST',{revision,matchId,action})
  const press=({revision,matchId}:Counter,action:string)=>json<Counter>(path,'POST',{revision,matchId,action})
  const patch=(match:Match,score:Match['score'],liveRevision?:number)=>
    request('score','PATCH',{match,tournamentId,score,liveRevision})
  return {request,json,read,state,save,goal,press,patch}
}

async function setup(t:TestContext,database=':memory:') {
  const adminKey=crypto.randomUUID()
  const server=createServer({database,adminKey,demo:true})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address=server.address()
  assert.ok(address && typeof address!=='string')
  const base='http://127.0.0.1:'+address.port
  const stop=async()=>{if(server.listening) await server[Symbol.asyncDispose]()}
  t.after(stop)
  const admin=device(base),guest=device(base)
  await admin.json('auth/admin','POST',{key:adminKey})
  const member=async (playerId:string)=>{
    const player=device(base)
    const {token}=await admin.json<{token:string}>('auth/link','POST',{playerId})
    await player.json('auth/redeem','POST',{token})
    return player
  }
  return {admin,guest,member,stop}
}

const last=(data:State)=>data.tournaments[0].rounds.at(-1)!.matches.at(-1)!

test('local health counts matches with unconfirmed goals without exposing players or fixtures',async t=>{
  const {admin,guest}=await setup(t)
  const data=await admin.state()
  const cup=data.tournaments[0]
  data.tournaments.push({...cup,id:'second-cup',name:'Abendrunde',rounds:[
    {id:'second-round',date:cup.date,matches:[{id:'second-game',a:['demo-jonas'],b:['demo-lena'],score:null}]},
  ]})
  const stored=await admin.save(data)
  async function checkCount(expected:number) {
    const health=await guest.json<{activeMatches:number}>('health')
    assert.equal(health.activeMatches,expected)
    assert.doesNotMatch(JSON.stringify(health),/demo-|second-|Abendrunde|Feierabend-Cup|Jonas Weber|lineup|goals/)
  }
  await checkCount(0)
  let live=await admin.read()
  for (let i=0;i<5;i++) live=await admin.press(live,'a')
  await checkCount(1)
  const other=await admin.json<Counter>('live/second-cup')
  const scored=await admin.json<Counter>('live/second-cup','POST',{...other,action:'b'})
  await checkCount(2)
  await admin.json('live/second-cup','POST',{...scored,action:'undo'})
  await checkCount(1)
  assert.deepEqual(await admin.state(),stored)
  assert.ok((await admin.patch(last(stored),[5,0],live.revision)).ok)
  await checkCount(0)
})

test('a late delete cannot discard live goals, and removing another game preserves the live counter',async t=>{
  const {admin,member}=await setup(t)
  const state=await admin.state()
  const current=last(state)
  const round=state.tournaments[0].rounds.at(-1)!
  round.sequential=true
  round.matches.push({id:'later',a:['demo-jonas'],b:['demo-lena'],score:null})
  const {version}=await admin.save(state)
  const other=await member('demo-lena')
  const command={tournamentId,matchId:current.id,version}
  const live=await admin.press(await admin.read(),'b')
  for (const who of [admin,other]) assert.equal((await who.request('game/delete','POST',command)).status,409)
  assert.deepEqual(await admin.read(),live)
  const updated=await other.json<State>('game/delete','POST',{...command,matchId:'later'})
  assert.deepEqual(await other.read(),live)
  await admin.press(live,'undo')
  const deleted=await other.json<State>('game/delete','POST',{...command,version:updated.version})
  assert.equal(last(deleted).id,round.matches.at(-3)!.id)
  assert.equal((await admin.read()).matchId,null)
})

test('Only participants and admins can count, stale taps conflict and interim goals never enter standings',async t=>{
  const {admin,guest,member}=await setup(t)
  const data=await admin.state(), match=last(data)
  const player=await member(match.a[0])
  const partner=await member(match.b[1])
  const observer=await member('demo-jonas')
  const start=await guest.read()
  assert.equal(start.matchId,match.id)
  assert.deepEqual(start.lineup,[match.a,match.b])
  assert.ok(start.revision>0)
  assert.deepEqual(start.goals,[])
  assert.equal((await guest.goal(start,'a')).status,403)
  assert.equal((await observer.goal(start,'undo')).status,403)
  assert.equal((await admin.goal(start,'other')).status,400)
  assert.equal((await admin.goal(start,'undo')).status,409)
  assert.equal((await admin.goal({...start,matchId:'not-first'},'a')).status,409)
  assert.equal((await admin.request(path,'DELETE')).status,405)
  assert.equal((await guest.request('live/no-such-tournament')).status,404)
  assert.equal((await admin.request(path,'POST',{action:'a',matchId:match.id})).status,400)
  const taps=await Promise.all([player.goal(start,'a'),partner.goal(start,'b')])
  assert.deepEqual(taps.map(r=>r.status).sort(),[200,409])
  const fresh=await guest.read()
  assert.deepEqual(fresh.goals,[taps[0].ok?'a':'b'])
  assert.deepEqual(await taps.find(r=>r.ok)!.json(),fresh)
  assert.deepEqual(await admin.read(),fresh)
  assert.deepEqual(await admin.state(),data)
  assert.equal((await admin.patch(match,[5,1])).status,409)
  assert.equal((await partner.patch(match,[5,0],fresh.revision)).status,409)
  assert.deepEqual(await admin.state(),data)
  data.tournaments[0].name='Nachtturnier'
  await admin.save(data)
  assert.deepEqual(await player.read(),fresh)
  const reset=await partner.press(fresh,'undo')
  assert.deepEqual(reset.goals,[])
  assert.ok(reset.revision>fresh.revision)
  assert.equal((await player.goal(start,'a')).status,409)
  assert.equal((await player.patch(match,[4,5])).status,200)
})

test('The fifth goal can be undone until confirmation, which must match the latest counter and can succeed once',async t=>{
  const {admin,guest,member}=await setup(t)
  const original=await admin.state(), match=last(original)
  const player=await member(match.a[0])
  let live=await player.read()
  for (const action of 'ababababa') live=await player.press(live,action)
  assert.deepEqual(await guest.read(),live)
  assert.equal((await admin.goal(live,'b')).status,409)
  assert.equal((await player.patch(match,[4,5],live.revision)).status,409)
  assert.equal((await admin.patch(match,[5,4])).status,409)
  assert.equal((await guest.patch(match,[5,4],live.revision)).status,403)
  const equal=await admin.press(live,'undo')
  assert.equal((await player.patch(match,[5,4],live.revision)).status,409)
  live=await player.press(equal,'b')
  assert.deepEqual(await admin.state(),original)
  const finals=await Promise.all([admin.patch(match,[4,5],live.revision),player.patch(match,[4,5],live.revision)])
  assert.deepEqual(finals.map(r=>r.status).sort(),[200,409])
  const result=await guest.state()
  assert.equal(result.version,original.version+1)
  assert.deepEqual(last(result).score,[4,5])
  assert.deepEqual(await guest.read(),{matchId:null,lineup:null,goals:[],revision:0})
  const corrected=await admin.patch(last(result),[5,3])
  assert.ok(corrected.ok)
  assert.ok((await admin.patch(last(await corrected.json()),null)).ok)
  const cleared=await guest.read()
  assert.equal(cleared.matchId,match.id)
  assert.deepEqual(cleared.goals,[])
  assert.ok(cleared.revision>live.revision)
  assert.equal((await player.patch(match,[4,5],live.revision)).status,409)
  assert.equal((await player.goal(live,'a')).status,409)
})

test('Changing the first game, lineup or participation discards a pending counter even if a game later returns',async t=>{
  const {admin,member}=await setup(t)
  let data=await admin.state()
  const first=last(data)
  const player=await member(first.a[0])
  const next={id:'later',a:['demo-jonas'],b:['demo-lena'],score:null}
  const round=data.tournaments[0].rounds.at(-1)!
  round.sequential=true
  round.matches.push(next)
  data=await admin.save(data)
  const before=await player.press(await admin.read(),'b')
  assert.equal((await admin.goal({...before,matchId:'later'},'b')).status,409)
  const pause=(pause:boolean)=>player.json<State>('player/pause','POST',{tournamentId,pause})
  await pause(true)
  const other=await admin.read()
  assert.equal(other.matchId,next.id)
  assert.deepEqual(other.goals,[])
  await admin.press(other,'a')
  data=await pause(false)
  const returned=await admin.read()
  assert.equal(returned.matchId,first.id)
  assert.deepEqual(returned.goals,[])
  assert.equal((await player.goal(before,'undo')).status,409)
  const saved=await admin.press(returned,'b')
  data.tournaments[0].rounds.at(-1)!.matches[2].b.reverse()
  data=await admin.save(data)
  assert.deepEqual((await admin.read()).goals,[])
  assert.deepEqual((await admin.read()).lineup,[first.a,[...first.b].reverse()])
  assert.equal((await player.goal(saved,'b')).status,409)
  await player.press(await admin.read(),'a')
  data=await admin.json<State>('round','POST',{action:'end',roundId:round.id,version:data.version,tournamentId})
  assert.deepEqual(await admin.read(),{matchId:null,lineup:null,revision:0,goals:[]})
  assert.ok(last(data).cancelled)
  data.tournaments=[]
  await admin.save(data)
  assert.equal((await admin.request(path)).status,404)
})

test('An in-progress counter survives a server restart and rejects a replayed tap',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'kicker-live-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const db=join(dir,'kicker.sqlite')
  const old=await setup(t,db)
  const empty=await old.guest.read()
  const live=await old.admin.press(empty,'a')
  await old.stop()
  const fresh=await setup(t,db)
  assert.deepEqual(await fresh.guest.read(),live)
  assert.equal((await fresh.admin.goal(empty,'a')).status,409)
  assert.deepEqual((await fresh.admin.press(live,'b')).goals,['a','b'])
})

test('A confirmed king match advances once and its successor expires before accepting a late tap',async t=>{
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const {admin,guest}=await setup(t)
  let data=await admin.state()
  const cup=data.tournaments[0]
  cup.rounds=[]
  cup.queue={...queueDefaults,king:true,format:'single',mode:'rolling',window:1,minutes:1}
  data=await admin.save(data)
  data=await admin.json<State>('round','POST',{tournamentId,action:'start',version:data.version})
  const first=last(data)
  let counter=await admin.read()
  for (const action of 'abbbabb') counter=await admin.press(counter,action)
  assert.deepEqual(await guest.state(),data)
  assert.ok((await admin.patch(first,[2,5],counter.revision)).ok)
  const updated=await guest.state()
  assert.equal(updated.tournaments[0].rounds[0].matches.length,2)
  const next=await guest.read()
  assert.equal(next.matchId,last(updated).id)
  assert.ok(next.lineup?.some(side=>side.includes(first.b[0])))
  assert.deepEqual(next.goals,[])
  const early=await admin.press(next,'a')
  now+=60001
  assert.equal((await admin.goal(early,'b')).status,409)
  assert.equal((await guest.read()).matchId,null)
  const round=(await guest.state()).tournaments[0].rounds[0]
  assert.equal(round.ended,'time')
  assert.deepEqual(round.matches[0].score,[2,5])
  assert.equal(round.matches[1].cancelled,true)
})
