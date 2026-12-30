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

import {pitchTitle,styleChoices,inheritedAccessAllowed} from '../src/pitches.ts'
test('source labels only replace generated pitch names',()=>{
  const pitch={name:'Unnamed climb · L1',printedLabel:'L1',kind:'PITCH'}
  assert.equal(pitchTitle(pitch),'L1')
  assert.equal(pitchTitle({...pitch,name:'Named'}),'Named')
  assert.equal(pitchTitle({...pitch,kind:'ROUTE'}),pitch.name)
})
test('group only co-cited STYLE observations and keep their original wording',()=>{
  const rows=['a','b'].map(id=>({id,text:id,kind:'STYLE',sourceId:'one',evidenceIds:['digest']}))
  const item={details:{protectionStyle:'UNKNOWN',information:{classifications:rows}}}
  assert.deepEqual(styleChoices(item),rows)
  for(const delta of [{sourceId:'other'},{kind:'TYPE'},{evidenceIds:[]},{id:'a'}]){
    item.details.information.classifications=[rows[0],{...rows[1],...delta}]
    assert.deepEqual(styleChoices(item),[])
  }
  item.details.information.classifications=rows
  item.details.protectionStyle='MIXED'
  assert.deepEqual(styleChoices(item),[])
})
test('sector fallback honors read scope and closures',()=>{
  const sector={id:'s',kind:'SECTOR',details:{},view:{record:{visibility:'PUBLIC'}}}
  assert.ok(inheritedAccessAllowed({details:{}},sector,'s'))
  for(const delta of [{id:'wrong'},{view:null},{lifecycle:'ARCHIVED'},{view:{record:{review:'PENDING'}}},
    {view:{record:{visibility:'PRIVATE'}}},{details:{information:{accessRules:[{kind:'CLOSURE'}]}}}])
    assert.equal(inheritedAccessAllowed({details:{}},{...sector,...delta},'s'),false)
  assert.equal(inheritedAccessAllowed({details:{accessNotices:[{text:'Closed for nesting'}]}},sector,'s'),false)
})

import {publicPlace, walkingAllowed} from '../src/pitches.ts'
test('area scope rejects a stale or restricted ancestor and never promotes withheld access',()=>{
  const area={id:'a',kind:'AREA',view:{record:{visibility:'PUBLIC'}},details:{}}
  assert.ok(publicPlace(area,'a','AREA'))
  assert.ok(!publicPlace(area,'other','AREA'))
  assert.ok(!publicPlace(area,'a','SECTOR'))
  assert.ok(!publicPlace({...area,details:{obsolete:true}},'a','AREA'))
  for(const rule of [{kind:'CLOSURE',recurrence:{start:'12-01',end:'02-15'}},{kind:'SITE_PRACTICE',id:'rockingest:withheld'}]){
    assert.equal(walkingAllowed([area,{details:{information:{accessRules:[rule]}}}]),false)
  }
})

import {formationRef} from '../src/pitches.ts'
test('formation rules follow the confirmed physical parent only',()=>{
  const sector={id:'s',kind:'SECTOR'}
  for(const kind of ['PROBLEM','ROUTE','PITCH']){
    const rock={id:'r',kind:kind==='PROBLEM'?'BOULDER':'CLIFF'}
    const item={kind,parentId:'r',view:{ancestors:[sector,rock]},details:{climb:{rockId:'r',sectorId:'s'}}}
    assert.deepEqual(formationRef(item),{...rock,sectorId:'s'})
    for(const delta of [{parentId:'other'},{details:{climb:{rockId:'other'}}},{view:{ancestors:[rock]}},
      {kind:'APPROACH'},{verification:{unverified:[{field:'climb'}]}},{details:{...item.details,verification:{unverified:[{field:'climb',key:'rockId'}]}}}]){
      assert.equal(formationRef({...item,...delta}),undefined)
    }
  }
})
