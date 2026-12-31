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

import {pitchDirectory,formationPitches} from '../src/pitch-directory.ts'
test('the list describes only the explicit owner, preserving route order, shared pitches, gaps and missing labels',()=>{
  const base={parentId:'wall',lifecycle:'ACTIVE'}
  const route=(id,pitchIds)=>({...base,kind:'ROUTE',name:'Repeats',id,details:{route:{pitchIds,pitchSequenceComplete:false}}})
  const pitch=(id,routeId)=>({...base,kind:'PITCH',name:'Unnamed climb · L2',id,details:{nameKnown:false,climb:{routeId,rockId:'wall'}}})
  const a=route('12345678a',['missing','p3','p2']),b=route('12345678b',['p2','p1'])
  const p1=pitch('p1',b.id),p2=pitch('p2',a.id),p3=pitch('p3',a.id)
  const blank={...pitch('blank',a.id),name:'Unnamed climb'}
  const entries=[blank,p2,p1,p3,a,b]
  const before=JSON.stringify(entries)
  const links=pitchDirectory('wall',entries)
  assert.equal(links.get('p2').owner,a)
  assert.notEqual(links.get('p2').suffix,links.get('p1').suffix)
  assert.equal(links.get('blank').rank,undefined)
  assert.equal(pitchTitle(blank),blank.name)
  assert.equal(pitchTitle(p2),'L2')
  assert.equal(pitchTitle({...p2,details:{nameKnown:true}}),p2.name)
  assert.equal(pitchTitle({...p2,details:{}}),p2.name)
  assert.deepEqual(formationPitches(entries,[a,b],links),[p3,p2,blank,p1])
  assert.deepEqual(formationPitches(entries,[b,a],links),[p1,p3,p2,blank])
  assert.equal(JSON.stringify(entries),before)
  for(const rows of [[p2,b],[p2,{...a,lifecycle:'ARCHIVED'}],[p2,{...a,parentId:'elsewhere'}],
    [p2,{...a,details:{routeHistory:{status:'DESTROYED'}}}],[{...p2,verification:{unverified:[{field:'climb',key:'routeId'}]}},a]]){
    assert.equal(pitchDirectory('wall',rows).size,0)
    assert.equal(formationPitches(rows,[],new Map()).length,1)
  }
})

test('scoped directions cannot lift a closure, missing parent or withholding',async()=>{
  const {accessDecision}=await import('../src/pitches.ts')
  const place=(id,...accessRules)=>({id,details:{information:{accessRules}}})
  const hold={kind:'SITE_PRACTICE',id:'rockingest:withheld'}
  const child=place('child',{kind:'SITE_PRACTICE',id:'rockingest:directions'})
  const parent=place('parent',hold)
  assert.deepEqual(accessDecision([child,parent],true),{blocked:true,scoped:child})
  assert.equal(accessDecision([child,parent],false).scoped,undefined)
  assert.equal(accessDecision([parent,child],true).scoped,undefined)
  assert.equal(accessDecision([child,parent,place('area',{kind:'CLOSURE',mandatory:false,validUntil:'2018-01-01'})],true).scoped,undefined)
  child.details.accessNotices=[{placeId:'parent',rule:hold}]
  assert.equal(accessDecision([child],true).blocked,true)
  assert.equal(accessDecision([child,place('parent')],true).blocked,false)
})
