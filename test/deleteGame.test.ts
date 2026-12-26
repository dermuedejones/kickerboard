import assert from 'node:assert/strict'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import test, { type TestContext } from 'node:test'
import { createServer } from '../server.ts'
import { defendingSide, gameRounds, queued, queueDefaults } from '../src/schedule.ts'
import type { Match, State, Tournament } from '../src/types.ts'

const tournamentId = 'cup'
const date = '2026-03-19'
const game = (id:string, a:string, b:string, score:Match['score']=null):Match => ({ id, a:[...a], b:[...b], score })
const games = (s:State) => gameRounds(s.tournaments[0]).flatMap(r=>r.matches)
const queue = (s:State) => queued(s.tournaments[0])

async function setup(t:TestContext, options:Partial<Tournament>={}) {
  const adminKey = crypto.randomUUID()
  const server = createServer({database:':memory:',demo:false,adminKey})
  t.after(()=>{ server.close() })
  function device() {
    let cookie = ''
    return async (path:string, method='GET', body?:unknown, expected=200) => {
      const req = new IncomingMessage(new Socket())
      req.url = '/api/'+path
      req.method = method
      req.headers = { cookie, 'content-type':'application/json' }
      if (body) req.push(Buffer.from(JSON.stringify(body)))
      req.push(null)
      const res = new ServerResponse(req)
      const reply = await new Promise<string>(resolve=>{
        res.end = ((value:string)=>{ resolve(value); return res }) as typeof res.end
        server.emit('request',req,res)
      })
      assert.equal(res.statusCode,expected,method+' '+path+' '+reply)
      cookie = String(res.getHeader('Set-Cookie') || '').split(';')[0] || cookie
      return JSON.parse(reply)
    }
  }
  const admin = device()
  await admin('auth/admin','POST',{key:adminKey})
  const read = ():Promise<State> => admin('state')
  const member = async (playerId:string) => {
    const user = device()
    const {token} = await admin('auth/link','POST',{playerId})
    await user('auth/redeem','POST',{token})
    return user
  }
  const remove = (user:ReturnType<typeof device>, {version}:State, matchId:string, expected=200):Promise<State> =>
    user('game/delete','POST',{tournamentId,matchId,version},expected)
  const score = (match:Match, expected=200):Promise<State> =>
    admin('score','PATCH',{tournamentId,match,score:[5,2]},expected)
  const round = ({version}:State, action:string):Promise<State> =>
    admin('round','POST',{tournamentId,version,action})
  const initial = await read()
  initial.players = [...'abcde'].map(id=>({id,name:id,image:''}))
  initial.tournaments = [{
    id:tournamentId, name:'Cup', date, players:[...'abcd'], kind:'day', finished:false,
    rounds:[{id:'r',date,matches:[game('first','a','b'),game('second','c','d')]}],
    ...options,
  },{
    id:'other', name:'Liga', date, players:['a','e'], kind:'league', finished:false,
    rounds:[{id:'elsewhere',date,matches:[game('unrelated','a','e')]}],
  }]
  const state:State = await admin('state','PUT',initial)
  return {admin,guest:device(),member,remove,read,round,score,state}
}

test('only admins and participants may delete open games, independently of insertion rights and lineup', async t=>{
  const {admin,guest,member,read,remove,state} = await setup(t,{paused:['d']})
  const outsider = await member('e')
  const player = await member('d')
  await remove(guest,state,'first',403)
  await outsider('game/delete','POST',{tournamentId,version:state.version,matchId:'first',playerId:'a',admin:true},403)
  await remove(admin,state,'unrelated',409)
  await remove(player,state,'missing',409)
  assert.deepEqual(await read(),state)
  const deleted = await remove(player,state,'first')
  assert.deepEqual(games(deleted),[game('second','c','d')])
  assert.deepEqual(deleted.tournaments[1],state.tournaments[1])
  assert.deepEqual(deleted.tournaments[0].paused,['d'])
  await remove(player,deleted,'first',409)
  await remove(admin,state,'second',409)
  assert.deepEqual(await read(),deleted)
  const empty = await remove(admin,deleted,'second')
  assert.deepEqual(games(empty),[])
  assert.deepEqual(empty.tournaments[1],state.tournaments[1])
})

test('deleting the next fixture advances the call, prunes only its reactions and rejects an old score sheet', async t=>{
  const past = game('played','a','c',[2,5])
  const first = game('first','ab','cd')
  const later = game('later','d','ab')
  const {admin,member,read,remove,score,state} = await setup(t,{
    rounds:[{id:'batch',date,sequential:true,matches:[past,first,later]}],
  })
  const react = (id:string,expected=200) => admin('reactions/cup','POST',{kind:'match',id,emoji:'👍'},expected)
  await react(first.id)
  await react(later.id)
  const deleted = await remove(await member('a'),state,first.id)
  assert.deepEqual(games(deleted),[past,later])
  assert.deepEqual(queue(deleted),[later])
  assert.equal((await admin('live/cup')).matchId,later.id)
  assert.deepEqual((await admin('reactions/cup')).items.map((item:{id:string})=>item.id),[later.id])
  await react(first.id,404)
  await score(first,409)
  const [stats] = (await admin('tournament-stats/cup')).items
  assert.deepEqual([stats.games,stats.goals,stats.reactions],[1,7,1])
  assert.deepEqual(await read(),deleted)
})

test('concurrent results and historical games cannot be erased through the open-game endpoint', async t=>{
  const first = game('first','a','b')
  const history:Match[] = [
    {...game('skipped','d','c'),skipped:true},
    {...game('cancelled','c','a'),skipped:true,cancelled:true},
    {...game('cleared','d','b'),skipped:true,scoreRemoved:true},
  ]
  const {admin,member,read,remove,score,state} = await setup(t,{
    rounds:[{id:'batch',date,sequential:true,matches:[...history,first]}],
  })
  const player = await member('b')
  const played = await score(first)
  await remove(player,state,first.id,409)
  for (const match of games(played)) {
    await remove(player,played,match.id,409)
    await remove(admin,played,match.id,409)
  }
  assert.deepEqual(await read(),played)
  played.tournaments[0].finished = true
  const ended:State = await admin('state','PUT',played)
  await remove(admin,ended,first.id,409)
  assert.deepEqual(await read(),ended)
})

test('deleting an extra game keeps the remaining extra and the original draw intact', async t=>{
  const {admin,member,remove,state} = await setup(t)
  const add = ({version}:State,a:string,b:string):Promise<State> =>
    admin('extra-game','POST',{tournamentId,version,a:[...a],b:[...b]})
  const one = await add(state,'ab','c')
  const two = await add(one,'a','b')
  const player = await member('d')
  const removed = await remove(player,two,queue(two)[0].id)
  assert.deepEqual(queue(removed),queue(one))
  assert.deepEqual(games(removed),games(one))
  const restored = await remove(admin,removed,queue(one)[0].id)
  assert.deepEqual(games(restored),games(state))
  assert.deepEqual(restored.tournaments[0].rounds,state.tournaments[0].rounds)
})

test('a running queue refills at the back, a paused queue waits for resume and neither consumes the game limit', async t=>{
  const {admin,member,remove,round,score,state} = await setup(t,{rounds:[],kind:'league',
    queue:{...queueDefaults,mode:'rolling',window:3,limit:3,format:'single'}})
  const started = await round(state,'start')
  const [first,second,third] = queue(started)
  const deleted = await remove(await member('a'),started,second.id)
  assert.deepEqual(deleted.tournaments[0].queue,started.tournaments[0].queue)
  assert.deepEqual(queue(deleted).slice(0,2),[first,third])
  assert.equal(queue(deleted).length,3)
  assert.ok(!games(deleted).some(m=>m.id===second.id))
  const paused = await round(deleted,'pause')
  const cut = await remove(admin,paused,first.id)
  assert.deepEqual(queue(cut),queue(paused).slice(1))
  const resumed = await round(cut,'resume')
  assert.equal(queue(resumed).length,3)
  assert.deepEqual(queue(resumed).slice(0,2),queue(cut))
  let latest = resumed
  for (const match of queue(resumed)) latest = await score(match)
  assert.equal(latest.tournaments[0].rounds[0].ended,'limit')
  assert.equal(games(latest).filter(m=>m.score).length,3)
})

test('deleting the last reservation in a paused queue allows a clean resume at the same limit', async t=>{
  const {member,remove,round,state} = await setup(t,{rounds:[],
    queue:{...queueDefaults,mode:'rolling',window:1,limit:1,format:'double'}})
  const paused = await round(await round(state,'start'),'pause')
  const [reservation] = queue(paused)
  const empty = await remove(await member('d'),paused,reservation.id)
  assert.deepEqual(games(empty),[])
  assert.equal(empty.tournaments[0].queue?.running,false)
  const resumed = await round(empty,'resume')
  assert.equal(queue(resumed).length,1)
  assert.notEqual(queue(resumed)[0].id,reservation.id)
  assert.equal(resumed.tournaments[0].queue?.limit,1)
})

test('a one-slot king queue remains operable after deleting its only game and keeps the eventual champion', async t=>{
  const {admin,member,remove,round,score,state} = await setup(t,{rounds:[],
    queue:{...queueDefaults,mode:'rolling',window:1,king:true,format:'single'}})
  const started = await round(state,'start')
  const [first] = queue(started)
  const redrawn = await remove(admin,started,first.id)
  assert.equal(queue(redrawn).length,1)
  assert.notEqual(queue(redrawn)[0].id,first.id)
  const crowned = await score(queue(redrawn)[0])
  const defender = defendingSide(crowned.tournaments[0].rounds.at(-1))
  assert.ok(defender)
  const [title] = queue(crowned)
  const changed = await remove(await member('c'),crowned,title.id)
  assert.deepEqual(defendingSide(changed.tournaments[0].rounds.at(-1)),defender)
  assert.equal(queue(changed).length,1)
  assert.notEqual(queue(changed)[0].id,title.id)
  assert.deepEqual(queue(changed)[0][defender.side],defender.ids)
})

test('deleting an accepted challenge frees the table for another invitation without removing a pending extra', async t=>{
  const {admin,member,remove,state} = await setup(t,{queue:{...queueDefaults,challenge:true,format:'single'},
    rounds:[{id:'challenge',date,challenge:true,matches:[game('duel','a','b')]}]})
  const saved:State = await admin('extra-game','POST',{tournamentId,version:state.version,a:['a'],b:['b','d']})
  const player = await member('c')
  const deleted = await remove(player,saved,'duel')
  assert.deepEqual(queue(deleted).map(m=>m.id),[queue(saved)[0].id])
  assert.ok(!games(deleted).some(m=>m.id==='duel'))
  const invited:State = await player('player/challenge','POST',{tournamentId,command:'invite',to:'a'})
  assert.equal(invited.tournaments[0].invitation?.to,'a')
})
