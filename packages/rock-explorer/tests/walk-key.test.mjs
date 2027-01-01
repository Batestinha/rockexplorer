const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {traceCaption} from '../src/walk-key.ts'
import {gapOffset} from '../src/gap-frame.ts'

const en = english => english, pt = (_, portuguese) => portuguese
const journey = {reviewed:true, scope:'PARTIAL', start:'GAP', end:'GAP', status:'WITHHELD', blocked:true, navigation:false}
const item = (...tags) => ({id:'line', view:{record:{id:'line',kind:'APPROACH',
  spatial:{evidenceIds:['rockingest:walk:v1',...tags]}}}})

test('a zoom stack over the start ring moves the whole trace without changing its span', () => {
  const compass = {left:12,right:56,top:12,bottom:144}
  const toolbar = {left:203,right:404,top:64,bottom:108}
  const line = {left:46,right:366,top:136.5,bottom:136.5}
  assert.deepEqual(gapOffset(412,273,line,[compass,toolbar]),[0,20.5])
  const lower = {...line,top:157,bottom:157}
  assert.equal(gapOffset(412,273,lower,[compass,toolbar]),undefined)
  assert.equal(gapOffset(412,273,line,[]),undefined)
})

test('avoid shifting a ring behind another control or off the opposite edge', () => {
  const compass = {left:12,right:56,top:12,bottom:144}
  const line = {left:46,right:366,top:127,bottom:127}
  assert.deepEqual(gapOffset(412,254,line,[compass]),[23,0])
  const button = {left:390,right:410,top:100,bottom:144}
  assert.deepEqual(gapOffset(412,254,line,[compass,button]),[0,30])
  assert.equal(gapOffset(412,254,line,[{left:0,right:412,top:0,bottom:254}]),undefined)
})

test('the map separates basis and both missing links from withheld directions', () => {
  const line = item('basis:documented')
  assert.equal(traceCaption(en,journey,line),'Documented line · Gaps at both ends · Directions withheld')
  assert.equal(traceCaption(pt,journey,line),'Traçado documentado · Faltam os troços inicial e final · Indicações omitidas')
  assert.match(traceCaption(en,{...journey,start:'TRAILHEAD',status:'CLOSED'},line),/Gap before destination · Closed · Directions withheld/)
  assert.match(traceCaption(pt,{...journey,end:'DESTINATION',status:'UNKNOWN'},line),/Falta o troço inicial · Acesso desconhecido · Indicações omitidas/)
})

test('no passage or basis promotion from geometry, unrelated records, sparse or conflicting evidence', () => {
  const partial = {...journey,status:'OPEN',blocked:false}
  assert.equal(traceCaption(en,partial,item('basis:field-verified')),'Line checked in the field · Gaps at both ends · Reported open · Not for navigation')
  for (const line of [{}, {...item('basis:documented'),id:'other'}, item('basis:documented','basis:inferred')]) {
    assert.equal(traceCaption(en,journey,line),'Reference only · Gaps at both ends · Directions withheld')
  }
  assert.equal(traceCaption(en,{...partial,start:'UNKNOWN',end:'UNKNOWN',scope:'UNKNOWN',status:'UNKNOWN'},item('basis:inferred')),
    'Inferred line · Coverage unknown · Access unknown · Not for navigation')
})
