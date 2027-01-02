const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {accessDates, credibleSeconds, accessSections, orderWalks, readableLegs, shownMetres } from '../src/access.ts'

const parking = (id, sectorIds, name = id) => ({ id, kind: 'PARKING', name, sectorIds })
const walk = (id, sectorId, parkingId, extra = {}) => ({ id, kind: 'APPROACH', name: id, sectorId, parkingId, ...extra })
const measure = r => ({ preferred: Boolean(r.preferred), seconds: r.seconds ?? null, metres: r.metres ?? null })
const ids = walks => walks.map(w => w.record.id)
const shape = s => [s.place?.id ?? null, s.parkings.map(g => [g.parking.id, ids(g.walks)]), ids(s.unlinked), ids(s.unavailable)]

test('a sector lists each parking with the walks that start there, then independent walks', () => {
  const entries = [walk('c', 's', 'p2'), parking('p2', ['s']), walk('slow', 's', 'p1', { seconds: 900 }), walk('lost', 's', null),
    walk('quick', 's', 'p1', { seconds: 60 }), walk('best', 's', 'p1', { preferred: true, seconds: 1200 }), parking('p1', ['s']), parking('empty', ['s'])]
  assert.deepEqual(accessSections(entries, [], false, measure).map(shape),
    [[null, [['p1', ['best', 'quick', 'slow']], ['p2', ['c']], ['empty', []]], ['lost'], []]])
})
test('a parking that is not available never hides its walk or adopts it elsewhere', () => {
  const lot = parking('p',['s']), other = parking('elsewhere',['s']), exact = walk('current','s','p')
  const stale = [{lifecycle:'ARCHIVED'}, {stage:'ARCHIVED'}, {obsolete:{reason:'retired'}}]
  const entries = [other, lot, walk('foreign','outside','p'), walk('other','s','elsewhere'), exact,
    ...stale.map((state,i) => walk('stale'+i,'s','p',state))]
  assert.deepEqual(parkingWalks(entries,'p','s'),[exact])
  assert.equal(linkedParking(exact,entries),lot)
  for(const state of stale) assert.equal(linkedParking(exact,[other,{...lot,...state}]),undefined)
  assert.deepEqual(accessSections(entries,[],false,measure,'s').map(shape),
    [[null,[['elsewhere',['other']],['p',['current']]],[],[]]])
  assert.deepEqual(accessSections([walk('a', 's', 'gone'), parking('p', ['s'])], [], false, measure).map(shape), [[null, [['p', []]], [], ['a']]])
})
test('each sector distinguishes a separate trailhead, an absent linked record and a linked walk', () => {
  const places = ['a','b','c'].map(id=>({id,kind:'SECTOR',name:id}))
  const partial = {spatial:{evidenceIds:['rockingest:walk:v1','scope:PARTIAL','start:TRAILHEAD','end:GAP','access:WITHHELD']}}
  const entries = [parking('p',['a','b']), walk('trail','a',null,partial), walk('linked','b','p'),
    walk('unlisted','c',null), walk('missing','c','gone'), {...parking('gone',['c']),stage:'ARCHIVED'}]
  assert.deepEqual(accessSections(entries,places,true,measure).map(shape),[
    ['a',[['p',[]]],['trail'],[]], ['b',[['p',['linked']]],[],[]], ['c',[],['unlisted'],['missing']]
  ])
  assert.deepEqual(accessSections(JSON.parse(JSON.stringify(entries)),[],false,measure,'a').map(shape),
    [[null,[['p',[]]],['trail'],[]]])
  assert.equal(fragment(partial).trailhead,true)
  assert.equal(fragment({...partial,parkingId:'p'}).trailhead,false)
  assert.equal(fragment({spatial:{evidenceIds:[...partial.spatial.evidenceIds,'start:GAP']}}).trailhead,false)
})
test('a wider place groups by sector and repeats a shared parking with only that sector’s walks', () => {
  const places = [{ id: 's2', kind: 'SECTOR', name: 'Beta' }, { id: 's1', kind: 'SECTOR', name: 'Alfa' }]
  const entries = [parking('p', ['s1', 's2']), walk('a', 's1', 'p'), walk('b', 's2', 'p'), walk('b0', 's2', null), parking('loose', [])]
  assert.deepEqual(accessSections(entries, places, true, measure).map(shape),
    [['s1', [['p', ['a']]], [], []], ['s2', [['p', ['b']]], ['b0'], []], [null, [['loose', []]], [], []]])
  // Every entry stays reachable when the names of the sectors are not supplied.
  assert.deepEqual(accessSections(entries, [], true, measure).map(shape), [[null, [['p', ['a', 'b']], ['loose', []]], ['b0'], []]])
  assert.deepEqual(accessSections([], places, true, measure), [])
})
test('unmeasured walks follow measured ones in a natural name order', () => {
  const rows = [walk('Walk 10', 's', null), walk('Walk 2', 's', null), walk('far', 's', null, { metres: 900 })].map(record => ({ record, ...measure(record) }))
  assert.deepEqual(orderWalks(rows).map(w => w.record.id), ['far', 'Walk 2', 'Walk 10'])
})
test('distances read as a person would say them', () => {
  assert.deepEqual([1061.477, 554, 11.2, 996, 12340].map(shownMetres).map(d => d.value + d.unit), ['1.1km', '550m', '11m', '1000m', '12.3km'])
})
test('short bends join the step before; uncertain sections stay and no distance is lost', () => {
  const legs = [['ESTIMATED', 4], ['FOLLOW', 554], ['LEFT', 11], ['LEFT', 17], ['RIGHT', 299], ['UNVERIFIED', 9], ['LEFT', 12]].map(([instruction, metres]) => ({ instruction, metres }))
  const steps = readableLegs(legs)
  assert.deepEqual(steps.map(l => [l.instruction, l.metres]), [['ESTIMATED', 4], ['FOLLOW', 582], ['RIGHT', 299], ['UNVERIFIED', 9], ['LEFT', 12]])
  assert.equal(legs[1].metres, 554)
})

test('a computed time no walker could match is left out',()=>{
  assert.equal(credibleSeconds(24480,1318),null)
  assert.equal(credibleSeconds(4020,1314),4020)
  assert.equal(credibleSeconds(45,5),45)
  assert.equal(credibleSeconds(900,null),900)
  assert.equal(credibleSeconds(undefined,100),null)
})

import { approachMode, fragment, linkedParking, parkingWalks } from '../src/access.ts'
test('junctions stay distinct from gaps and override cached directions',()=>{
  const cached={legs:[{instruction:'FOLLOW',metres:250}]}
  for(const status of ['OPEN','WITHHELD'])for(const end of ['GAP','NETWORK_JUNCTION']){
    const r=walk('branch','s',null,{segmentIds:['leg'],spatial:{evidenceIds:['rockingest:walk:v1',
      'access:'+status,'basis:field-verified','scope:PARTIAL','start:NETWORK_JUNCTION','end:'+end]}})
    const info=fragment(r)
    assert(info.startJunction&&!info.startGap)
    assert.equal(info.endJunction,end==='NETWORK_JUNCTION')
    assert.equal(info.endGap,end==='GAP')
    assert.equal(approachMode(r,cached),'partial')
    assert.equal(linkedParking(r,[parking('p',['s'])]),undefined)
  }
})
test('a saved junction never inherits a trailhead or a target from conflicting tags', () => {
  const tags = ['rockingest:walk:v1','scope:PARTIAL','start:TRAILHEAD','end:GAP','toward:rock:1']
  const record = {spatial:{evidenceIds:tags}}
  const journey = {reviewed:true,scope:'PARTIAL',start:'NETWORK_JUNCTION',end:'NETWORK_JUNCTION',status:'WITHHELD'}
  const updated = fragment(record,journey)
  assert(updated.startJunction && updated.endJunction && !updated.trailhead)
  assert.deepEqual(updated.targets,[])
  const mixed = fragment(record,{...journey,start:'TRAILHEAD'})
  assert(mixed.trailhead && mixed.endJunction && !mixed.startJunction)
  tags.push('start:NETWORK_JUNCTION','end:NETWORK_JUNCTION')
  const ambiguous = fragment(record)
  assert(!ambiguous.trailhead && !ambiguous.startJunction && !ambiguous.endJunction && ambiguous.endGap)
  assert.deepEqual(ambiguous.targets,[])
})
test('reviewed junctions replace stale gap tags as a pair even in sparse saved details', () => {
  const old = walk('a','s',null,{segmentIds:['leg'],spatial:{evidenceIds:[
    'rockingest:walk:v1','scope:PARTIAL','start:GAP','end:DESTINATION','access:OPEN']}})
  const cached = {legs:[{instruction:'FOLLOW',metres:250}]}
  for (const [start,end] of [['NETWORK_JUNCTION','NETWORK_JUNCTION'],['NETWORK_JUNCTION','GAP'],['GAP','NETWORK_JUNCTION']]) {
    const journey = {reviewed:true,start,end,scope:'PARTIAL',status:'WITHHELD',blocked:true,navigation:false}
    const info = fragment(old,journey)
    assert.equal(info.startJunction,start==='NETWORK_JUNCTION')
    assert.equal(info.endJunction,end==='NETWORK_JUNCTION')
    assert.equal(info.startGap,start==='GAP')
    assert.equal(info.endGap,end==='GAP')
    assert.equal(info.status,'WITHHELD')
    assert.deepEqual(fragment(undefined,journey),info)
    const gap = {...old,spatial:{evidenceIds:['rockingest:walk:v1','end:GAP','toward:rock:1']}}
    assert.deepEqual(fragment(gap,journey).targets,end==='GAP' ? ['rock'] : [])
    assert.equal(approachMode(old,cached,undefined,journey),'partial')
  }
})

test('written access never uses source geometry, cached walks or parking as a mapped path', () => {
  const lot = parking('P',['s'])
  const source = {sectorId:'s',description:'Access: Along the track', parkingId:'P', segmentIds:[], sourceAccess:{originalLine:[[1,2],[3,4]]}}
  const walk = {legs:[{instruction:'FOLLOW',metres:250}]}
  assert.equal(approachMode(source,walk,lot),'written')
  assert.equal(approachMode({...source,description:' '},undefined,lot),'unmapped')
  const traced = {...source,segmentIds:['trail']}
  assert.equal(approachMode(traced,walk),'unverified')
  assert.equal(approachMode(traced,walk,parking('other',['s'])),'unverified')
  const reviewed = (r,...tags) => ({...r,spatial:{evidenceIds:['rockingest:walk:v1','basis:field-verified',...tags]}})
  const open = reviewed(lot,'access:OPEN')
  open.spatial.point = {type:'Point',coordinates:[1,2]}
  walk.coordinates = [[1,2],[3,4]]
  const route = reviewed(traced,'access:OPEN','scope:COMPLETE','start:PARKING','end:DESTINATION')
  assert.equal(approachMode(route,walk,open),'mapped')
  assert.equal(approachMode(route,walk,reviewed(lot,'access:UNKNOWN')),'unknown')
  assert.equal(approachMode(reviewed(traced,'access:UNKNOWN'),walk,open),'unknown')
  assert.equal(approachMode(reviewed(traced,'access:OPEN','scope:PARTIAL','end:GAP'),walk,open),'partial')
  assert.equal(approachMode(reviewed(traced,'access:OPEN','scope:COMPLETE','start:TRAILHEAD','end:DESTINATION'),walk,open),'unverified')
  assert.equal(approachMode(route,walk,open,{navigation:false,status:'OPEN',scope:'COMPLETE',start:'PARKING',end:'DESTINATION'}),'unverified')
  assert.equal(approachMode(traced,undefined,lot),'written')
  assert.equal(approachMode(traced,walk,lot),'mapped')
  assert.equal(approachMode({...traced,approachTerminal:{outcome:'UNREACHED'}},walk,lot),'partial')
  for (const instruction of ['UNVERIFIED','ESTIMATED']) {
    assert.equal(approachMode(traced,{legs:[...walk.legs,{instruction,metres:4}]},lot),'partial')
  }
})

test('a saved reviewed walk must still start at the current parking point, even when both IDs match', () => {
  const tags = ['rockingest:walk:v1','basis:field-verified','access:OPEN']
  const route = walk('a','s','p',{segmentIds:['leg'],spatial:{evidenceIds:[...tags,'scope:COMPLETE','start:PARKING','end:DESTINATION']}})
  const at = coordinates => ({...parking('p',['s']),spatial:{evidenceIds:tags,point:{type:'Point',coordinates}}})
  const saved = {coordinates:[[1,2],[3,4]],legs:[{from:0,to:1,instruction:'FOLLOW',metres:250}]}
  assert.deepEqual(parkingWalks([route],'p','s'),[route])
  assert.equal(approachMode(route,saved,at([1,2])),'mapped')
  for (const point of [[1.00001,2],[1,2.00001],[3,4],null]) {
    assert.equal(approachMode(route,saved,at(point)),'unverified')
  }
  for (const coordinates of [undefined,[],[[1,2]]]) {
    assert.equal(approachMode(route,{...saved,coordinates},at([1,2])),'unverified')
  }
  const reversed = {...route,spatial:{evidenceIds:[...route.spatial.evidenceIds,'reverse:leg']}}
  // The owner's projected walk is already in travel order.
  assert.equal(approachMode(reversed,saved,at([1,2])),'mapped')
  assert.equal(approachMode(reversed,saved,at([3,4])),'unverified')
})

test('one parking can have a traced route, an incomplete path and a written alternative', () => {
  const approach = {kind:'APPROACH',name:'Lane',sectorId:'s',parkingId:'p',segmentIds:['trail']}
  const records = [{id:'p',kind:'PARKING',name:'Park',sectorIds:['s']},
    {...approach,id:'a'}, {...approach,id:'b',approachTerminal:{outcome:'STARTS_INSIDE'}},
    {...approach,id:'c',description:'Walk up the lane',segmentIds:[]}]
  const sections = accessSections(records,[],false,r=>({
    mode:approachMode(r,{legs:[{instruction:'FOLLOW',metres:250}]},linkedParking(r,records)),preferred:false,seconds:null,metres:null
  }))
  assert.deepEqual(sections[0].parkings[0].walks.map(w=>w.mode),['mapped','partial','written'])
})

test('cards and sparse saved details report the same explicit gaps independently of prose and cached legs', () => {
  const cached = {legs:[{instruction:'FOLLOW',metres:250}]}
  const record = walk('a','s',null,{segmentIds:['leg'],description:'',approachPreference:{preferred:true}})
  for (const [start,end] of [['GAP','GAP'],['GAP','DESTINATION'],['TRAILHEAD','GAP']]) {
    const journey = {reviewed:true,start,end,scope:'PARTIAL',status:'WITHHELD',blocked:true,navigation:false}
    const card = {...record,description:'Text '.repeat(200),spatial:{evidenceIds:[
      'rockingest:walk:v1','scope:PARTIAL','start:'+start,'end:'+end,'access:WITHHELD']}}
    const info = fragment(card)
    assert.equal(info.trailhead,start==='TRAILHEAD')
    assert.equal(info.startGap,start==='GAP')
    assert.equal(info.endGap,end==='GAP')
    assert.equal(info.status,'WITHHELD')
    assert.deepEqual(fragment(record,journey),info)
    assert.deepEqual(fragment(undefined,journey),info)
    assert.equal(approachMode(card,cached),'partial')
    assert.equal(approachMode(record,cached,undefined,journey),'partial')
  }
})

test('a reviewed journey owns both endpoints without reviving stale advice or inventing a gap', () => {
  const old = walk('a','s',null,{segmentIds:['leg'],spatial:{evidenceIds:[
    'rockingest:walk:v1','scope:PARTIAL','start:GAP','end:DESTINATION','access:OPEN']}})
  const current = {reviewed:true,scope:'PARTIAL',start:'TRAILHEAD',end:'GAP',status:'UNKNOWN',navigation:false}
  assert.equal(fragment(old,current).trailhead,true)
  const staleStart = {...old,spatial:{evidenceIds:['rockingest:walk:v1','scope:PARTIAL','start:TRAILHEAD']}}
  assert.equal(fragment(staleStart,{...current,start:'GAP'}).trailhead,false)
  assert.equal(fragment(old,current).startGap,false)
  assert.equal(fragment(old,current).endGap,true)
  assert.equal(fragment(old,current).status,'UNKNOWN')
  const complete = {...current,scope:'COMPLETE',end:'DESTINATION',status:'OPEN',navigation:true,blocked:false}
  assert.equal(fragment(old,complete),undefined)
  assert.notEqual(approachMode(old,{legs:[{instruction:'FOLLOW',metres:20}]},undefined,complete),'mapped')
  assert.equal(fragment(undefined,{...current,reviewed:false}),undefined)
  const unknown=fragment(undefined,{...current,scope:'UNKNOWN',start:'UNKNOWN',end:'UNKNOWN'})
  assert.ok(unknown.unknown && !unknown.startGap && !unknown.endGap)
})

test('source and observation dates cannot look like the end of a restriction', () => {
  const en = a => a, pt = (_, b) => b
  const rule = { validFrom: '2025-03-10', sourceDate: '2025-03-08', observedAt: '2025-03-09T14:30:00Z' }
  assert.equal(accessDates(en, rule), 'From 2025-03-10 · Source date 2025-03-08')
  assert.equal(accessDates(pt, { ...rule, validUntil: '2025-03-14' }),
    'Desde 2025-03-10 · Até 2025-03-14 · Data da fonte 2025-03-08')
  assert.equal(accessDates(en, { observedAt: rule.observedAt }), 'Observed on 2025-03-09')
  assert.equal(accessDates(pt, { observedAt: rule.observedAt }), 'Observado em 2025-03-09')
  assert.equal(accessDates(en, {}), '')
})

test('restricted parking remains linked for inspection and cannot authorize stale cached directions',async()=>{
  const {parkingRestriction,approachMode}=await import('../src/access.ts')
  const path=walk('a','s','p',{segmentIds:['leg']})
  for(const marker of ['rockingest:walk:v1','rockingest:parking:v1']){
    const lot=(...tags)=>({...parking('p',['s','b']),spatial:{evidenceIds:[marker,...tags]}})
    assert.equal(parkingRestriction(lot()),'UNKNOWN')
    assert.equal(approachMode(path,{legs:[{instruction:'FOLLOW'}]},lot()),'unknown')
    assert.equal(parkingRestriction(lot('access:OPEN')),undefined)
    assert.equal(parkingRestriction(lot('access:OPEN','access:WITHHELD')),'WITHHELD')
    for(const status of ['UNKNOWN','WITHHELD','CLOSED']){
      const record=lot('access:'+status)
      assert.equal(parkingRestriction(record),status)
      assert.equal(linkedParking(path,[record]),record)
      assert.equal(approachMode(path,{legs:[{instruction:'FOLLOW'}]},record),'unknown')
    }
  }
  assert.equal(parkingRestriction(parking('p',['s'])),undefined)
})
