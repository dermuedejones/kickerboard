import assert from 'node:assert/strict'
import { once } from 'node:events'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { queueDefaults } from '../src/schedule.ts'
import { demoId as tournamentId } from '../src/seed.ts'
import type { State } from '../src/types.ts'

async function setup(t:TestContext) {
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:true,adminKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server[Symbol.asyncDispose]())
  const address = server.address()
  assert.ok(address && typeof address!=='string')
  const base = 'http://127.0.0.1:'+address.port+'/api/'
  function device() {
    let cookie = ''
    async function request(path:string,body?:unknown,method=body?'POST':'GET') {
      const res = await fetch(base+path,{
        method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body),
      })
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie
      return res
    }
    async function json<T=State>(path:string,body?:unknown,method?:string):Promise<T> {
      const res = await request(path,body,method)
      const value = await res.json()
      assert.equal(res.status,200,JSON.stringify(value))
      return value
    }
    async function challenge(command:string,fields:Record<string,string>) {
      const res = await request('player/challenge',{tournamentId,command,...fields})
      await res.json()
      return res.status
    }
    return {
      request,json,
      invite:(to:string)=>challenge('invite',{to}),
      accept:(id:string)=>challenge('accept',{id}),
      cancel:(id:string)=>challenge('cancel',{id}),
      pause:(pause:boolean)=>json('player/pause',{tournamentId,pause}),
    }
  }
  const admin = device(), guest = device()
  await admin.json('auth/admin',{key:adminKey})
  const state = ()=>guest.json('state')
  const save = (data:State)=>admin.json('state',data,'PUT')
  const data = await state()
  const cup = data.tournaments[0]
  cup.rounds = []
  const [a,b,c,other] = cup.players
  cup.players = [a,b,c]
  cup.queue = {...queueDefaults,format:'single',challenge:true}
  await save(data)
  async function member(playerId:string) {
    const client = device()
    const {token} = await admin.json<{token:string}>('auth/link',{playerId})
    await client.json('auth/redeem',{token})
    return client
  }
  const [sender,recipient,observer] = await Promise.all(cup.players.map(member))
  const invitation = async () => {
    const offer = (await state()).tournaments[0].invitation
    assert.ok(offer)
    return offer
  }
  return {admin,guest,state,save,member,sender,recipient,observer,invitation,a,b,c,other}
}

test('Only active participants can invite and only the named recipient can accept',async t=>{
  const {admin,guest,state,member,sender,recipient,observer,invitation,a,b,other} = await setup(t)
  const outsider = await member(other)
  for (const client of [guest,admin,outsider]) assert.equal(await client.invite(b),403)
  assert.equal(await sender.invite(a),400)
  assert.equal(await sender.invite(other),400)
  assert.equal(await sender.invite(b),200)
  const offer = await invitation()
  assert.deepEqual(offer,{id:offer.id,from:a,to:b})
  const waiting = await state()
  assert.deepEqual(waiting.tournaments[0].rounds,[])
  for (const client of [guest,admin,outsider,observer,sender]) assert.equal(await client.accept(offer.id),403)
  for (const client of [guest,outsider,observer]) assert.equal(await client.cancel(offer.id),403)
  assert.deepEqual(await state(),waiting)
  assert.equal(await recipient.cancel(offer.id),200)
  assert.equal((await state()).tournaments[0].invitation,undefined)
})

test('Duplicate requests create a single offer and round, and stale IDs cannot act on a rematch',async t=>{
  const {sender,recipient,observer,invitation,state,b,c} = await setup(t)
  assert.deepEqual((await Promise.all([sender.invite(b),sender.invite(b)])).sort(),[200,409])
  const old = await invitation()
  assert.equal(await sender.cancel(old.id),200)
  assert.equal(await sender.invite(b),200)
  const fresh = await invitation()
  assert.notEqual(fresh.id,old.id)
  assert.equal(await recipient.accept(old.id),409)
  assert.equal(await sender.cancel(old.id),409)
  assert.deepEqual(await invitation(),fresh)
  assert.deepEqual((await Promise.all([recipient.accept(fresh.id),recipient.accept(fresh.id)])).sort(),[200,409])
  assert.equal(await observer.invite(b),409)
  assert.equal(await sender.invite(c),409)
  const cup = (await state()).tournaments[0]
  assert.equal(cup.invitation,undefined)
  assert.equal(cup.rounds.length,1)
  assert.equal(cup.rounds[0].challenge,true)
  assert.equal(cup.rounds[0].matches.length,1)
  const [match] = cup.rounds[0].matches
  assert.deepEqual([match.a,match.b,match.score],[[fresh.from],[fresh.to],null])
})

test('Pausing either party invalidates consent and resuming never restores an old offer',async t=>{
  const {sender,recipient,observer,invitation,state,b,c} = await setup(t)
  for (const party of [sender,recipient]) {
    assert.equal(await sender.invite(b),200)
    const offer = await invitation()
    await observer.pause(true)
    assert.deepEqual(await invitation(),offer)
    await observer.pause(false)
    await party.pause(true)
    assert.equal((await state()).tournaments[0].invitation,undefined)
    assert.equal(await party.invite(c),403)
    assert.equal(await sender.invite(b),party===sender ? 403 : 400)
    await party.pause(false)
    assert.equal(await recipient.accept(offer.id),409)
    assert.deepEqual((await state()).tournaments[0].rounds,[])
  }
})

test('A challenge owns the live table until scored, then a new offer can start or be closed',async t=>{
  const {admin,guest,sender,recipient,observer,state,save,invitation,a,b} = await setup(t)
  const live = ()=>guest.json<{matchId:string|null}>('live/'+tournamentId)
  assert.equal(await sender.invite(b),200)
  assert.equal((await live()).matchId,null)
  assert.equal(await recipient.accept((await invitation()).id),200)
  const match = (await state()).tournaments[0].rounds[0].matches[0]
  assert.equal((await live()).matchId,match.id)
  await recipient.pause(true)
  assert.equal((await live()).matchId,null)
  assert.equal(await observer.invite(a),409)
  await recipient.pause(false)
  assert.equal((await live()).matchId,match.id)
  const result = {tournamentId,match,score:[5,3]}
  assert.equal((await observer.request('score',result,'PATCH')).status,403)
  const scored = await recipient.json('score',result,'PATCH')
  const played = scored.tournaments[0].rounds[0].matches[0]
  assert.deepEqual(played.score,result.score)
  assert.equal((await live()).matchId,null)
  assert.equal(await observer.invite(a),200)
  const offer = await invitation()
  const corrected = await admin.json('score',{tournamentId,match:played,score:null},'PATCH')
  assert.ok(corrected.tournaments[0].rounds[0].matches[0].scoreRemoved)
  assert.deepEqual(await invitation(),offer)
  assert.equal((await live()).matchId,null)
  assert.equal(await admin.cancel(offer.id),200)
  assert.equal(await observer.invite(a),200)
  const last = await invitation()
  const data = await state()
  data.tournaments[0].queue!.challenge = false
  const closed = await save(data)
  assert.equal(closed.tournaments[0].invitation,undefined)
  assert.equal(await sender.accept(last.id),409)
  assert.equal(await observer.invite(a),409)
})
