import assert from 'node:assert/strict'
import test from 'node:test'
import { controlRound, defendingSide, outstanding, queueDefaults, queued, reconcile, rollingRound } from '../src/schedule.ts'
import type { QueueSettings, Tournament } from '../src/types.ts'

function cup(n:number,settings:Partial<QueueSettings>={}):Tournament {
  return {
    id:'cup',name:'König',date:'2026-03-16',kind:'day',finished:false,rounds:[],
    players:Array.from({length:n},(_,i)=>'p'+i),
    queue:{...queueDefaults,mode:'rolling',king:true,window:1,format:'single',...settings},
  }
}
function next(t:Tournament) {
  const games = queued(t)
  assert.equal(games.length,1)
  assert.equal(t.rounds.flatMap(r=>r.matches).filter(outstanding).length,1)
  const [m] = games
  const size = t.queue!.format==='double' ? 2 : 1
  assert.equal(m.a.length,size)
  assert.equal(m.b.length,size)
  assert.equal(new Set([...m.a,...m.b]).size,size*2)
  return m
}

for (const strategy of ['balanced','throughput'] as const) {
  for (const format of ['single','double'] as const) {
    test('King of the table retains the winning side and rotates challengers · '+format+' · '+strategy,()=>{
      const count = format==='double' ? 8 : 5
      const t = cup(count,{strategy,format})
      assert.ok(controlRound(t,'start'))
      const round = rollingRound(t)!
      assert.equal(round.king,true)
      const defenders = next(t).b
      const counts = new Map(t.players.filter(id=>!defenders.includes(id)).map(id=>[id,0]))
      for(let i=0;i<30;i++) {
        const match = next(t)
        assert.deepEqual(match.b,defenders)
        match.score = [2,5]
        for (const id of match.a) counts.set(id,counts.get(id)!+1)
        assert.ok(Math.max(...counts.values()) - Math.min(...counts.values()) <= 1)
        assert.ok(reconcile(t))
        assert.ok(!reconcile(t))
        assert.ok(next(t).a.every(id=>!match.a.includes(id)))
      }
      const challenger = next(t)
      challenger.score = [5,4]
      assert.ok(reconcile(t))
      assert.deepEqual(next(t).a,challenger.a)
      assert.ok(next(t).b.every(id=>!defenders.includes(id)))
      assert.equal(rollingRound(t),round)
      assert.equal(t.rounds.length,1)
      assert.equal(new Set(round.matches.map(m=>m.id)).size,32)
    })
  }
}

test('A postponed defense waits, a skipped defense yields the table, and players can return',()=>{
  const t = cup(6,{format:'double'})
  assert.ok(controlRound(t,'start'))
  const first = next(t)
  first.score = [5,3]
  reconcile(t)
  const defense = next(t)
  t.paused = [defense.a[0]]
  assert.equal(reconcile(t),false)
  assert.deepEqual(queued(t),[])
  assert.equal(rollingRound(t)!.matches.length,2)
  t.paused = []
  reconcile(t)
  assert.equal(next(t),defense)
  t.paused = [defense.a[0]]
  t.queue!.pause='skip'
  assert.ok(reconcile(t))
  assert.equal(defense.skipped,true)
  const fresh = next(t)
  assert.ok(![...fresh.a,...fresh.b].includes(defense.a[0]))
  t.paused=[]
  reconcile(t)
  assert.equal(next(t),fresh)
})

test('Roster additions, redraws and corrections respect the incumbent and committed pairings',()=>{
  const t = cup(3)
  assert.ok(controlRound(t,'start'))
  const first = next(t)
  first.score = [0,5]
  reconcile(t)
  const old = next(t)
  t.players.push('new')
  assert.equal(reconcile(t),false)
  assert.equal(next(t),old)
  assert.ok(controlRound(t,'redraw'))
  const fresh = next(t)
  assert.notEqual(fresh.id,old.id)
  assert.deepEqual(fresh.a,['new'])
  assert.deepEqual(fresh.b,first.b)
  first.score = [5,3]
  assert.equal(reconcile(t),false)
  assert.equal(next(t),fresh)
  assert.ok(controlRound(t,'redraw'))
  assert.deepEqual(next(t).a,first.a)
  assert.deepEqual(defendingSide(rollingRound(t))?.ids,first.a)
})

test('Planner pause, game limit, new round and expiry start and end a reign independently',()=>{
  const t = cup(2,{limit:2,minutes:1})
  assert.ok(controlRound(t,'start',1000))
  const firstRound = rollingRound(t)!
  assert.ok(controlRound(t,'pause',1010))
  next(t).score=[5,4]
  reconcile(t,1020)
  assert.deepEqual(queued(t),[])
  assert.ok(controlRound(t,'resume',1030))
  next(t).score=[1,5]
  assert.ok(reconcile(t,1040))
  assert.equal(firstRound.ended,'limit')
  assert.deepEqual(queued(t),[])
  t.queue!.limit=0
  assert.ok(controlRound(t,'start',1050))
  const secondRound = rollingRound(t)!
  assert.equal(defendingSide(secondRound),undefined)
  const only = next(t)
  assert.ok(reconcile(t,61050))
  assert.equal(secondRound.ended,'time')
  assert.equal(only.cancelled,true)
  assert.equal(t.rounds.length,2)
})
