import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aggregateEncounters, encounterDefaults as defaults, encounterKey, encounterRankings, validEncounterSettings,
} from '../src/encounters.ts'
import type { Match, Player, RankingRow } from '../src/types.ts'

function game(a: string, b: string, score: Match['score']): Match {
  return { id: a + '-' + b, a:[...a], b:[...b], score }
}

function points(rows: RankingRow[]) {
  return Object.fromEntries(rows.map(row => [row.id, row.rating]))
}

test('encounter settings require both sets of five percentages and bounded simulation parameters', () => {
  assert.deepEqual(defaults, {
    iterations:1000, start:100, bonus:10, single:[10,9,8,4,2], double:[10,9,8,4,2],
  })
  assert.ok(validEncounterSettings(defaults))
  assert.ok(validEncounterSettings({ ...defaults, start:0, bonus:0, iterations:1, double:[100,0,1.25,8,14] }))
  assert.ok(validEncounterSettings({ ...defaults, iterations:10000, start:1000000, bonus:1000000 }))
  for (const patch of [
    { iterations:0 }, { iterations:10001 }, { iterations:0.5 }, { iterations:'5' },
    { start:NaN }, { start:-1 }, { start:1000001 }, { bonus:-1 }, { bonus:Infinity },
    { single:[4,3,2,1] }, { single:[100.1,0,0,0,0] }, { single:[5,4,3,'2',1] },
    { double:[5,4,3,2,-1] }, { double:[5,4,3,2,1,0] }, { double:new Array(5) },
  ]) assert.equal(validEncounterSettings({ ...defaults, ...patch }),false)
  for (const invalid of [null, 3, undefined, {}, true]) assert.equal(validEncounterSettings(invalid),false)
})

test('reversed singles produce one encounter with the two requested aggregate scores', () => {
  const first = [game('A','B',[5,3]),game('B','A',[2,5]),game('A','B',[4,5])]
  const [encounter] = aggregateEncounters(first,[])
  assert.deepEqual(encounter.goals,[14,10])
  assert.deepEqual(encounter.score,[5,3])
  assert.equal(encounter.played,3)
  assert.deepEqual(encounterRankings(first,defaults,[]),[
    {id:'A',rank:1,rating:114.4,played:1,wins:1,losses:0,goalsFor:5,goalsAgainst:3},
    {id:'B',rank:2,rating:105.6,played:1,wins:0,losses:1,goalsFor:3,goalsAgainst:5},
  ])
  const close: Match['score'][] = [[5,4],[4,5],[5,4],[4,5],[5,0],[0,5],[4,5]]
  const games = close.map(score => game('A','B',score))
  const [second] = aggregateEncounters(games,[])
  assert.deepEqual(second.goals,[27,28])
  assert.deepEqual(second.score,[4,5])
  assert.deepEqual(points(encounterRankings(games,defaults,[])),{A:107.8,B:112.2})
})

test('a tied total goes to the alphabetically first registered name regardless of ID or nickname', () => {
  const roster: Player[] = [
    {id:'A',name:'Zora',nickname:'A',image:''}, {id:'B',name:'Änne',nickname:'Z',image:''},
    {id:'C',name:'Klaus',image:''}, {id:'D',name:'Anton',image:''},
  ]
  const singles = [game('A','B',[5,1]),game('B','A',[5,1])]
  assert.deepEqual(aggregateEncounters(singles,roster)[0].score,[4,5])
  const doubles = [game('AB','CD',[5,0]),game('DC','BA',[5,0])]
  assert.deepEqual(aggregateEncounters(doubles,roster)[0].score,[5,4]) // Änne before Anton in German
  const other = [game('AC','BD',[5,1]),game('BD','CA',[5,1])]
  assert.deepEqual(aggregateEncounters(other,roster)[0].score,[4,5])
})

test('partner order and sides are interchangeable but different pairings stay separate', () => {
  const first = game('BA','CD',[5,2])
  const reversed = game('DC','AB',[2,5])
  const different = game('AC','DB',[4,5])
  assert.equal(encounterKey(first),encounterKey(reversed))
  assert.notEqual(encounterKey(first),encounterKey(different))
  assert.notEqual(encounterKey({a:['a-b','c'],b:['d']}),encounterKey({a:['a','b-c'],b:['d']}))
  const groups = aggregateEncounters([first,reversed,different],[])
  assert.equal(groups.length,2)
  assert.deepEqual(groups.find(g => g.key === encounterKey(first)), {
    key:encounterKey(first),a:['A','B'],b:['C','D'],goals:[10,4],score:[5,2],played:2,
  })
  const mixed = [game('AB','C',[5,3]),game('C','BA',[2,5])]
  assert.deepEqual(aggregateEncounters(mixed,[])[0].goals,[10,5])
  assert.equal(aggregateEncounters([...mixed,first],[]).length,2)
})

test('removed or corrected results rebuild the encounter from the remaining valid games', () => {
  const valid = [game('A','B',[5,0]),game('B','A',[5,4])]
  const invalid = [
    game('A','B',null),game('A','B',[5,5]),game('A','B',[1,4]),game('A','B',[6,5]),
    game('A','B',[5,-1]),game('A','B',[3.5,5]),game('AA','B',[5,0]),game('A','AB',[5,1]),
    game('','A',[5,3]),game('ABC','D',[5,3]),{...game('A','B',[5,1]),skipped:true},
  ]
  const games = [...valid,...invalid]
  assert.deepEqual(aggregateEncounters(games,[])[0].goals,[9,5])
  valid[0].score = [2,5]
  assert.deepEqual(aggregateEncounters(games,[])[0].goals,[6,10])
  valid[0].score = null
  assert.deepEqual(aggregateEncounters(games,[])[0].score,[4,5])
  valid[1].score = null
  assert.deepEqual(aggregateEncounters(games,[]),[])
  assert.deepEqual(encounterRankings(games,defaults,[]),[])
})

test('each result uses its own percentage after adding the bonus to the starting balance', () => {
  const settings = { ...defaults, start:197, bonus:3, single:[0,1.25,15,20,100], double:[50,5,4,3,2] }
  for (let n = 0; n < 5; n++) {
    const games = [game('A','B',[5,n]),game('C','D',[n,5]),game('EF','GH',[5,n])]
    const solo = 2 * settings.single[n]
    const duo = 2 * settings.double[n]
    assert.deepEqual(points(encounterRankings(games,settings,[])),{
      A:200+solo,B:200-solo,C:200-solo,D:200+solo,E:200+duo,F:200+duo,G:200-duo,H:200-duo,
    })
  }
})

test('all bonuses are applied up front, exactly once for each distinct pairing', () => {
  const games = [game('A','B',[5,3]),game('B','A',[3,5]),game('C','B',[5,1]),game('C','AB',[1,5])]
  const settings = { ...defaults, start:72, bonus:8, single:[0,0,0,0,0], double:[0,0,0,0,0] }
  assert.deepEqual(points(encounterRankings(games,settings,[],'all',['D'])),{ A:88, B:96, C:88, D:72 })
  const losses = [game('A','B',[5,0]),game('C','B',[5,0])]
  // B starts with 72 + 2 × 8, then loses 10% twice, independent of order.
  const b = encounterRankings(losses,{ ...settings, single:defaults.single },[]).find(r=>r.id==='B')!
  assert.ok(Math.abs(b.rating - 88 * 0.9 * 0.9) < 1e-8)
})

test('two shuffled orders average transfers from each loser’s actual running balance', () => {
  const games = [game('A','B',[5,0]),game('B','C',[5,0])]
  // AB then BC gives 122/119/99. BC then AB gives 123.1/117.9/99.
  const settings = { ...defaults, iterations:2 }
  assert.deepEqual(points(encounterRankings(games,settings,[])),{A:122.55,B:118.45,C:99})
  const both = [game('A','E',[5,0]),game('AB','CD',[0,5])]
  // After AE singles, A pays 13.1 and B pays 11. C and D each receive 12.05.
  // In the opposite order, C and D each receive 11.5.
  assert.deepEqual(points(encounterRankings(both,settings,[])),{A:118.45,B:99,C:121.775,D:121.775,E:99})
})

test('mixed games share the losing pool equally, using separate role balances in filtered views', () => {
  const settings = { ...defaults, double:[20,9,8,4,2] }
  assert.deepEqual(points(encounterRankings([game('A','BC',[5,0])],settings,[])),{A:154,B:88,C:88})
  assert.deepEqual(points(encounterRankings([game('BC','A',[5,0])],settings,[])),{A:88,B:121,C:121})
  const mixed = [game('A','BC',[5,0]),game('DA','E',[0,5])]
  assert.deepEqual(points(encounterRankings(mixed,settings,[],'single')),{A:154,E:154})
  assert.deepEqual(points(encounterRankings(mixed,settings,[],'double')),{A:88,B:88,C:88,D:88})
  assert.deepEqual(encounterRankings([...mixed,game('AB','CD',[5,1])],settings,[],'single'),
    encounterRankings(mixed,settings,[],'single'))
  assert.deepEqual(encounterRankings([...mixed,game('A','C',[5,1])],settings,[],'double'),
    encounterRankings(mixed,settings,[],'double'))
})

test('unplayed participants come last and tied display values share rank without truncating balances', () => {
  const ratings = { ...defaults, bonus:0, single:[100,4.004,4,0,0] }
  const rows = encounterRankings([game('A','B',[5,1]),game('C','D',[5,2])],ratings,[],'all',['E','E','A'])
  assert.deepEqual(rows.map(row=>[row.id,row.rank]),[['A',1],['C',1],['B',3],['D',3],['E',5]])
  assert.ok(Math.abs(rows[0].rating - 104.004) < 1e-8)
  assert.equal(rows.at(-1)?.rating,100)
  assert.equal(rows.at(-1)?.played,0)
  // 1.005 displays as 1.01 while 0.995 and 1 display as 1.
  const half = { ...defaults, start:1, bonus:0, single:[0.5,0,0,0,0] }
  const tied = encounterRankings([game('A','B',[5,0]),game('C','D',[5,1])],half,[])
  assert.deepEqual(tied.map(row=>row.rank),[1,2,2,2])
})

test('shuffles conserve the total, are reproducible across devices and do not mutate inputs', () => {
  const games = [
    game('A','B',[5,0]),game('C','AB',[5,4]),game('AB','CD',[5,4]),game('AC','BD',[1,5]),
    game('B','A',[5,4]),game('B','D',[5,2]),game('D','AC',[0,5]),
  ]
  const original = structuredClone(games)
  const rows = encounterRankings(games,defaults,[])
  assert.deepEqual(games,original)
  const reversed = games.toReversed().map(m=>game(m.b.toReversed().join(''),m.a.toReversed().join(''),[m.score![1],m.score![0]]))
  assert.deepEqual(encounterRankings(reversed,defaults,[]),rows)
  assert.deepEqual(encounterRankings(games,defaults,[]),rows)
  assert.notDeepEqual(encounterRankings(games,{...defaults,iterations:1},[]),rows)
  assert.ok(Math.abs(rows.reduce((total,row) => total + row.rating, 0) - (4*100 + 18*10)) < 1e-8)
})
