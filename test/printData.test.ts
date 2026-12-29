import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextFixtures } from '../src/classic.ts'
import { printGames, printTournament } from '../src/printData.ts'
import type { Match, Tournament } from '../src/types.ts'

function cup():Tournament {
  return {
    id:'cup', name:'Sommercup', date:'2026-07-04', kind:'league', finished:false,
    players:['a','b','c','d','e'], rounds:[],
  }
}

test('printed numbers, sides and dates match the schedule even when extras have priority', () => {
  const t = cup()
  const pair = {a:['a'], b:['b','c']}
  t.paused = ['d']
  t.rounds = [
    {id:'r1',date:t.date,matches:[{...pair,id:'m1',score:[2,5]}]},
    {id:'r2',date:'2026-07-06',sequential:true,matches:[
      {...pair,id:'m2',score:null,skipped:true,cancelled:true},
      {...pair,id:'m3',score:null,skipped:true},
      {...pair,id:'m4',score:null,skipped:true,scoreRemoved:true},
      {...pair,id:'m5',score:null,a:['d']},
      {...pair,id:'m6',score:null},
    ]},
  ]
  t.extraGames = [
    {...pair,id:'e1',extra:true,date:'2026-07-05',score:[5,1]},
    {...pair,id:'e2',extra:true,date:'2026-07-06',roundId:'r2',score:null},
  ]
  const original = structuredClone(t)
  const {games,played,goals,open,groups,winner} = printTournament(t)
  assert.deepEqual(games.map(g => [g.number,g.match.id,g.stage,g.status]), [
    ['#1','m1','Runde 1','Gespielt'],
    ['#2','m2','Runde 2','Abgesagt'],
    ['#3','m3','Runde 2','Übersprungen'],
    ['#4','m4','Runde 2','Ergebnis entfernt'],
    ['#5','m5','Runde 2','Verschoben'],
    ['#6','m6','Runde 2','Offen'],
    ['Z1','e1','Zusatzspiel','Gespielt'],
    ['Z2','e2','Zusatzspiel','Offen'],
  ])
  assert.deepEqual(games[0].match,t.rounds[0].matches[0])
  assert.equal(games[6].date,'2026-07-05')
  assert.deepEqual([played,goals,open,groups,winner],[2,13,3,[],undefined])
  assert.deepEqual(t,original)
})

test('a printed cup uses the official groups and final, excluding deleted fixtures and independent results', () => {
  const t = cup()
  const groups = [[['a','b'],['c']],[['d'],['e']]]
  t.classic = {groups,format:'mixed',groupCount:2,qualifiers:1}
  const matches:Match[] = nextFixtures(t).slice(1).map(pair=>({...pair,id:'g',score:[5,2]}))
  t.rounds.push({id:'group',date:t.date,matches,omittedGroupGames:[0]})
  const [final] = nextFixtures(t)
  assert.deepEqual(final.a,['a','b'])
  const match:Match = {...final,id:'f',score:null}
  t.rounds.push({id:'final',date:t.date,matches:[match]})
  t.extraGames = [{...final,id:'x',date:t.date,extra:true,score:[3,5]}]
  assert.equal(printTournament(t).winner,undefined)
  assert.deepEqual(printGames(t).map(g=>g.stage),['Gruppe B','Finale','Zusatzspiel'])
  match.score = [5,4]
  const result = printTournament(t)
  assert.deepEqual(result.winner,['a','b'])
  assert.deepEqual(result.groups.map(g=>[g.name,g.rows[0].points]),[['Gruppe A',0],['Gruppe B',3]])
  assert.deepEqual([result.played,result.goals,result.open],[3,24,0])
})
