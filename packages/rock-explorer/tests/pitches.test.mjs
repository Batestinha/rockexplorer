const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
import assert from 'node:assert/strict'
import {orderedPitches,pitchCount} from '../src/pitches.ts'

test('unknown, incomplete and stated pitch counts stay distinct even on older snapshots',()=>{
  const route={pitchIds:[],pitchSequenceComplete:false,statedPitchCount:null}
  assert.equal(pitchCount({pitchCount:1}),null)
  assert.equal(pitchCount({pitchCount:1,route}),null)
  assert.equal(pitchCount({route:{...route,statedPitchCount:1}}),1)
  assert.equal(pitchCount({route:{...route,pitchIds:['b','a']}}),null)
  assert.equal(pitchCount({route:{...route,pitchIds:['b','a'],pitchSequenceComplete:true}}),2)
  assert.equal(pitchCount({route:{...route,pitchIds:['b'],statedPitchCount:3}}),3)
})

test('use route order and authorized pitch summaries only, preserving gaps and zero counts',()=>{
  const a={kind:'PITCH',id:'a',grade:null,roped:{boltCount:0}}
  const b={kind:'PITCH',id:'b',grade:'6c'}
  assert.deepEqual(orderedPitches(['b','missing','c','a'],[a,b,{kind:'ROUTE',id:'c'}]),[b,undefined,undefined,a])
})
