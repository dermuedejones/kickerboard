import assert from 'node:assert/strict'
import test from 'node:test'
import { rankings } from '../src/elo.ts'
import { playerStats } from '../src/playerStats.ts'
import { defaults, demoId, seed } from '../src/seed.ts'
import type { Match, State, Tournament } from '../src/types.ts'

function cup(matches:Match[]):Tournament {
  const date = '2026-03-01'
  return {
    id:'cup', date, name:'Testliga', kind:'league', finished:false,
    players:['A','B','C','D'], rounds:[{id:'round', date, sequential:true, matches}],
  }
}
const state = (matches:Match[]):State => ({...seed(), tournaments:[cup(matches)]})

test('all-time statistics exclude the demo but it can be selected explicitly', () => {
  const data = seed()
  const id = data.players[0].id
  const empty = playerStats(data, id)
  assert.equal(empty.row.played, 0)
  assert.equal(empty.row.rating, 1000)
  assert.equal(empty.streak, 0)
  assert.equal(empty.partner, undefined)
  const demo = playerStats(data, id, demoId)
  assert.deepEqual([demo.row.played,demo.row.wins,demo.streak], [4,4,4])
  assert.deepEqual(demo.recent.map(r => r.conceded), [1,4,2,3])
  const real = cup([{id:'one',a:[id],b:['B'],score:[1,5]}])
  real.players.push(id)
  real.scoring = {mode:'points', elo:{...defaults, k:80}}
  data.tournaments.push(real)
  const global = playerStats(data, id)
  assert.deepEqual([global.row.played,global.row.rating,global.method], [1,984,'elo'])
  const local = playerStats(data, id, real.id)
  assert.deepEqual([local.row.wins,local.method,local.row.rank], [0,'points',2])
})

test('mixed roles and goals are counted from the player’s side, with the most frequent teammate', () => {
  const data = state([
    {id:'1',a:['B','D'],b:['A'],score:[0,5]},
    {id:'2',a:['C'],b:['A','B'],score:[5,1]},
    {id:'3',a:['A','B'],b:['C','D'],score:[5,2]},
    {id:'4',a:['B'],b:['C','A'],score:[4,5]},
    {id:'5',a:['B'],b:['C'],score:[5,4]},
    {id:'6',a:['A'],b:['B'],score:null,skipped:true,scoreRemoved:true},
    {id:'7',a:['A'],b:['B'],score:[5,5]},
  ])
  const stats = playerStats(data,'A')
  assert.deepEqual(stats.row, rankings(data.tournaments[0].rounds[0].matches,defaults).find(r=>r.id==='A'))
  assert.deepEqual(stats.single, {played:1,wins:1,goalsFor:5,goalsAgainst:0})
  assert.deepEqual(stats.double, {played:3,wins:2,goalsFor:11,goalsAgainst:11})
  assert.deepEqual(stats.partner, {id:'B',played:2,wins:1})
  assert.equal(stats.streak,2)
})

test('recent form follows play time rather than scheduled order and streaks can exceed five', () => {
  const data = state(Array.from({length:7},(_,i) => ({
    id:String(i), a:['A'], b:['B'], score:i===6 ? [5,2] : [i%5,5], playedAt:7-i,
  })))
  const stats = playerStats(data,'A')
  assert.equal(stats.streak,6)
  assert.deepEqual(stats.recent.map(r=>r.scored), [4,3,2,1,0])
})
