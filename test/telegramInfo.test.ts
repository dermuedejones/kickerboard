import assert from 'node:assert/strict'
import test from 'node:test'
import { seed } from '../src/seed.ts'
import type { Match } from '../src/types.ts'
import { telegramFixture, telegramInfo, telegramResult, telegramTurn } from '../src/telegramInfo.ts'

function setup() {
  const state=seed()
  const t=state.tournaments[0]
  const [a,b,c,d]=t.players
  t.players=[a,b,c,d]
  t.rounds=t.rounds.slice(0,1)
  t.name='Sommercup'
  const matches:Match[]=[]
  t.rounds[0].matches=matches
  state.players[0].nickname='Jo'
  return {state,t,a,b,c,d,matches}
}

test('Telegram uses actual play order, includes extras and shows goals only for the current game',()=>{
  const {state,t,a,b,c,d,matches}=setup()
  matches.push({id:'paused',a:[d],b:[a],score:null})
  for (let i=0;i<4;i++) matches.push({id:String(i),a:[a],b:[c],score:null})
  t.paused=[d]
  const extra={id:'extra',extra:true as const,date:t.date,a:[c],b:[b,a],score:null}
  t.extraGames=[extra]
  const live={matchId:extra.id,goals:['b','a','b']}
  assert.equal(telegramFixture(state,extra),'Max Berger gegen Lena Hoffmann & Jo')
  assert.match(telegramTurn(state,t,extra),/Sommercup\nMax Berger gegen Lena Hoffmann & Jo/)
  const plan=telegramInfo('plan',state,t,null,live)
  assert.match(plan,/1\. Max Berger 1:2 Lena Hoffmann & Jo\n2\. Jo gegen Max Berger/)
  assert.equal(plan.split('\n').length,4)
  assert.doesNotMatch(plan,/Mia Becker/)
  assert.match(telegramInfo('live',state,t,null,live),/1:2/)
  assert.doesNotMatch(telegramInfo('live',state,t,null,{...live,matchId:'paused'}),/1:2/)
  assert.match(telegramInfo('ich',state,t,d),/Du pausierst/)
  assert.match(telegramInfo('ich',state,t,a),/Jetzt am Tisch/)
  assert.doesNotMatch(telegramInfo('ich',state,t,null),/Max|Jo|Lena/)
  t.finished=true
  assert.match(telegramInfo('live',state,t,null),/beendet/)
  assert.doesNotMatch(telegramInfo('plan',state,t,null),/Max/)
})

test('Telegram reports the five newest scores including manual games, and handles empty queues',()=>{
  const {state,t,a,b,c,matches}=setup()
  assert.match(telegramInfo('live',state,t,null),/kein Spiel/)
  assert.match(telegramInfo('ergebnisse',state,t,null),/Noch keine/)
  for(let i=0;i<5;i++) matches.push({id:String(i),a:[a],b:[b],score:[5,i],playedAt:i+1})
  const extra={id:'ordered',extra:true as const,date:t.date,a:[b],b:[a,c],score:[1,5] as [number,number],playedAt:10}
  t.extraGames=[extra]
  const before=structuredClone(state)
  const recent=telegramInfo('ergebnisse',state,t,null)
  assert.equal(recent.split('\n').length,6)
  assert.match(recent,/Sommercup\nLena Hoffmann 1:5 Jo & Max Berger\nJo 5:4/)
  assert.doesNotMatch(recent,/5:0/)
  assert.match(telegramInfo('live',state,t,null),/Letztes Ergebnis · Lena Hoffmann 1:5/)
  assert.match(telegramResult(state,t,extra),/Lena Hoffmann 1:5 Jo & Max Berger/)
  assert.deepEqual(state,before)
})

test('Telegram mirrors tournament scoring, tied ranks and private stats with upcoming position',()=>{
  const {state,t,a,b,c,d,matches}=setup()
  t.scoring={mode:'points',elo:state.settings}
  matches.push({id:'played',a:[b,a],b:[c],score:[5,3]}, {id:'m1',a:[b],b:[c],score:null},
    {id:'m2',a:[d],b:[a],score:null})
  const table=telegramInfo('tabelle',state,t,null)
  assert.match(table,/Klassische Punkte/)
  assert.match(table,/1\. Jo · 3 · 1\/0/)
  assert.match(table,/1\. Lena Hoffmann · 3 · 1\/0/)
  assert.match(table,/3\. Max Berger · 0 · 0\/1/)
  assert.match(table,/– Mia Becker/)
  const me=telegramInfo('ich',state,t,a)
  assert.match(me,/Platz 1 · Klassische Punkte 3/)
  assert.match(me,/Tore 5:3/)
  assert.match(me,/Position 2\nMia Becker gegen Jo/)
  t.scoring.mode='winRate'
  assert.match(telegramInfo('tabelle',state,t,null),/Jo · 100 %/)
  t.scoring.mode='encounters'
  matches.push({id:'repeat',a:[c],b:[a,b],score:[5,4]})
  assert.match(telegramInfo('ich',state,t,a),/Begegnungen 1 · Siege 1/)
})

test('Telegram bounds long tables and never interpolates private IDs, links or multiline commands',()=>{
  const {state,t,a,matches}=setup()
  t.name='Sommer\nhttps://example.test/secret'
  state.players[0].nickname='Joe\u202e\n/stop @someone t.me/kicker'
  const match={id:'secret-id',a:[a],b:['missing-id'],score:null}
  matches.push(match)
  const turn=telegramTurn(state,t,match)
  assert.equal(turn.split('\n').length,2)
  assert.doesNotMatch(turn,/@|\/|https|\u202e|secret|missing|demo-|t\.me/)
  for(let i=0;i<200;i++){
    t.players.push('p'+i)
    state.players.push({id:'p'+i,name:'Testname'.repeat(9)+i,image:''})
  }
  const message=telegramInfo('tabelle',state,t,null)
  assert.ok(message.length<3700)
  assert.match(message,/weitere Plätze in der App/)
})
