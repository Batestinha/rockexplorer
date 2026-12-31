const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {accessDates, credibleSeconds, accessSections, orderWalks, readableLegs, shownMetres } from '../src/access.ts'

const parking = (id, sectorIds, name = id) => ({ id, kind: 'PARKING', name, sectorIds })
const walk = (id, sectorId, parkingId, extra = {}) => ({ id, kind: 'APPROACH', name: id, sectorId, parkingId, ...extra })
const measure = r => ({ preferred: Boolean(r.preferred), seconds: r.seconds ?? null, metres: r.metres ?? null })
const shape = s => [s.place?.id ?? null, s.parkings.map(g => [g.parking.id, g.walks.map(w => w.record.id)]), s.unknown.map(w => w.record.id)]

test('a sector lists each parking with the walks that start there, and unknown parking last', () => {
  const entries = [walk('c', 's', 'p2'), parking('p2', ['s']), walk('slow', 's', 'p1', { seconds: 900 }), walk('lost', 's', null),
    walk('quick', 's', 'p1', { seconds: 60 }), walk('best', 's', 'p1', { preferred: true, seconds: 1200 }), parking('p1', ['s']), parking('empty', ['s'])]
  assert.deepEqual(accessSections(entries, [], false, measure).map(shape),
    [[null, [['p1', ['best', 'quick', 'slow']], ['p2', ['c']], ['empty', []]], ['lost']]])
})
test('a parking that is not available never hides its walk or adopts it elsewhere', () => {
  assert.deepEqual(accessSections([walk('a', 's', 'gone'), parking('p', ['s'])], [], false, measure).map(shape), [[null, [['p', []]], ['a']]])
})
test('a wider place groups by sector and repeats a shared parking with only that sector’s walks', () => {
  const places = [{ id: 's2', kind: 'SECTOR', name: 'Beta' }, { id: 's1', kind: 'SECTOR', name: 'Alfa' }]
  const entries = [parking('p', ['s1', 's2']), walk('a', 's1', 'p'), walk('b', 's2', 'p'), walk('b0', 's2', null), parking('loose', [])]
  assert.deepEqual(accessSections(entries, places, true, measure).map(shape),
    [['s1', [['p', ['a']]], []], ['s2', [['p', ['b']]], ['b0']], [null, [['loose', []]], []]])
  // Every entry stays reachable when the names of the sectors are not supplied.
  assert.deepEqual(accessSections(entries, [], true, measure).map(shape), [[null, [['p', ['a', 'b']], ['loose', []]], ['b0']]])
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

import { approachMode } from '../src/access.ts'
test('written access never uses source geometry, cached walks or parking as a mapped path', () => {
  const source = {description:'Access: Along the track', parkingId:'P', segmentIds:[], sourceAccess:{originalLine:[[1,2],[3,4]]}}
  const walk = {legs:[{instruction:'FOLLOW',metres:250}]}
  assert.equal(approachMode(source,walk),'written')
  assert.equal(approachMode({...source,description:' '}),'unmapped')
  const traced = {...source,segmentIds:['trail']}
  assert.equal(approachMode(traced),'written')
  assert.equal(approachMode(traced,walk),'mapped')
  assert.equal(approachMode({...traced,approachTerminal:{outcome:'UNREACHED'}},walk),'partial')
  for (const instruction of ['UNVERIFIED','ESTIMATED']) {
    assert.equal(approachMode(traced,{legs:[...walk.legs,{instruction,metres:4}]}),'partial')
  }
})

test('one parking can have a traced route, an incomplete path and a written alternative', () => {
  const approach = {kind:'APPROACH',name:'Lane',sectorId:'s',parkingId:'p',segmentIds:['trail']}
  const records = [{id:'p',kind:'PARKING',name:'Park',sectorIds:['s']},
    {...approach,id:'a'}, {...approach,id:'b',approachTerminal:{outcome:'STARTS_INSIDE'}},
    {...approach,id:'c',description:'Walk up the lane',segmentIds:[]}]
  const sections = accessSections(records,[],false,r=>({
    mode:approachMode(r,{legs:[{instruction:'FOLLOW',metres:250}]}),preferred:false,seconds:null,metres:null
  }))
  assert.deepEqual(sections[0].parkings[0].walks.map(w=>w.mode),['mapped','partial','written'])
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
