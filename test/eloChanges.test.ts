import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaults } from '../src/seed.ts'
import { rankings } from '../src/elo.ts'
import { completedRatings } from '../src/eloChanges.ts'
import type { Match } from '../src/types.ts'

const pending:Match = {id:'m',a:['a'],b:['b','c'],score:null}
const win:Match = {...pending,score:[5,1]}
const other:Match = {id:'old',a:['b'],b:['a'],score:[5,0]}
const settings = {...defaults,k:64,mixed:75}
const view = (...matches:Match[]) => ({matches,settings,scope:'cup'})

test('the first mixed result uses the configured weight and a 1000 starting point for each player',()=>{
  const result = completedRatings(view(pending),view(win))
  assert.deepEqual([...result!.changes],[
    ['a',{from:1000,to:1024}], ['b',{from:1000,to:976}], ['c',{from:1000,to:976}],
  ])
})

test('deltas compare shuffled averages including earlier games and respect singles/doubles filters',()=>{
  for (const mode of ['single','double','all'] as const) {
    const before = rankings([other],settings,mode)
    const after = rankings([other,win],settings,mode)
    const current = completedRatings({...view(other,pending),rows:before},{...view(other,win),rows:after})
    for (const id of ['a','b','c']) {
      const row = after.find(r=>r.id===id)
      assert.deepEqual(current!.changes.get(id),row ? {from:before.find(r=>r.id===id)?.rating ?? 1000,to:row.rating} : undefined)
    }
  }
})

test('only new games in the current selection announce a rating change',()=>{
  const before = view(other,pending)
  assert.equal(completedRatings(before,view(other,pending)),undefined)
  assert.equal(completedRatings(before,{...view(other,win),scope:'different'}),null)
  assert.equal(completedRatings(before,view(win)),null)
  assert.equal(completedRatings(before,view({...other,score:[5,2]},win)),null)
  assert.equal(completedRatings(before,view(other,{...win,a:['d']})),null)
  assert.equal(completedRatings(before,{...view(other,win),tournamentMatches:[other]}),null)
  assert.equal(completedRatings(view({...pending,skipped:true}),view(win)),null)
  assert.equal(completedRatings(view(win),view(pending)),null)
  assert.equal(completedRatings(view(),view(win)),null)
})
