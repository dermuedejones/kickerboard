import assert from 'node:assert/strict'
import test from 'node:test'
import { changesAtTable } from '../src/arenaEvents.ts'
import type { Match } from '../src/types.ts'

const first:Match={id:'one',a:['red'],b:['blue','green'],score:null}
const second:Match={id:'two',a:['green'],b:['red'],score:null}
const played:Match={...first,score:[3,5],playedAt:42}
const table={matches:[first,second],first}
const live=(goals:('a'|'b')[])=>{
  const a=goals.filter(side=>side==='a').length
  const score:[number,number]=[a,goals.length-a]
  return {...table,live:{goals,score}}
}

test('First counter snapshot, repeated snapshots and undo do not cheer',()=>{
  const current=live(['a','b'])
  assert.equal(changesAtTable(table,current).event,undefined)
  assert.equal(changesAtTable(current,live(['a','b'])).event,undefined)
  const undo=changesAtTable(current,live(['a']))
  assert.equal(undo.undo,true)
  assert.equal(undo.event,undefined)
})

test('A batch of goals shows the latest side and score once, even at five',()=>{
  const change=changesAtTable(live(['a']),live(['a','b','b','b','b','b']))
  assert.deepEqual(change.event,{cue:'goal',match:first,side:'b',score:[1,5]})
})

test('Confirmation celebrates the win and queues the new pairing separately',()=>{
  const now={matches:[played,second],first:second}
  const change=changesAtTable(table,now)
  assert.deepEqual(change.event,{cue:'win',match:played,side:'b',score:[3,5]})
  assert.equal(change.intro,second)
  assert.equal(changesAtTable(now,{...now,matches:[{...played},second]}).event,undefined)
  assert.equal(changesAtTable(table,{...now,live:live(['a']).live}).intro,undefined)
})

test('Corrections, late entries and changed lineups do not count as new victories',()=>{
  const removed:Match={...first,skipped:true,scoreRemoved:true}
  const cancelled:Match={...first,skipped:true,cancelled:true}
  for (const old of [played,removed,cancelled,{...first,a:['substitute']}]) {
    const corrected:Match={...played,score:[5,4]}
    assert.equal(changesAtTable({matches:[old]},{matches:[corrected]}).event,undefined)
  }
  assert.equal(changesAtTable({matches:[played]},table).intro,undefined)
})
