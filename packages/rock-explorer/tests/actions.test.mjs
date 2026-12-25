const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {contextualActions} from '../src/actions.ts'

const all=()=>true
const ids=(item,granted=all)=>contextualActions(item,granted).map(a=>a.id)

test('every kind of record offers its own editing inside Explore',()=>{
  assert.deepEqual(ids({id:'s',kind:'SECTOR'}),['edit','boundary','child'])
  assert.deepEqual(ids({id:'r',kind:'REGION'}),['edit','boundary','child'])
  assert.deepEqual(ids({id:'b',kind:'BOULDER'}),['edit','draw','photograph','climb','reposition'])
  assert.deepEqual(ids({id:'c',kind:'CLIFF'}),['edit','draw','climb','reposition'])
  assert.deepEqual(ids({id:'p',kind:'PROBLEM',parentId:'b',parentKind:'BOULDER'}),['edit','draw','photos'])
  assert.deepEqual(ids({id:'r',kind:'ROUTE',parentId:'s',parentKind:'SECTOR',rockId:'c'}),['edit','draw','photos','child'])
  assert.deepEqual(ids({id:'l',kind:'PITCH',parentId:'r',parentKind:'ROUTE'}),['edit'])
  assert.deepEqual(ids({id:'a',kind:'APPROACH'}),['geometry'])
  assert.deepEqual(ids({id:'x',kind:'SEARCH_AREA',lifecycle:'DEVELOPMENT_STARTED'}),['searched','boundary','complete','bust'])
})

test('actions follow effective grants and a climber gets none',()=>{
  const none=()=>false
  for(const kind of ['REGION','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH','APPROACH','SEARCH_AREA','PARKING'])
    assert.deepEqual(ids({id:'x',kind},none),[])
  const draw=action=>action==='rockdev.topo.draw'
  assert.deepEqual(ids({id:'b',kind:'BOULDER'},draw),['draw','photograph'])
  // Someone who works in RockDev without any editing grant can still read the terrain of a boulder or a cliff.
  assert.deepEqual(contextualActions({id:'b',kind:'BOULDER'},none,true).map(a=>[a.id,a.page,a.changes.selected]),[['terrain','terrain','b']])
  assert.deepEqual(contextualActions({id:'c',kind:'CLIFF'},all,true).map(a=>a.id),['edit','draw','climb','reposition','terrain'])
  assert.deepEqual(contextualActions({id:'s',kind:'SECTOR'},none,true),[])
  // Moving a boulder that has a position is a curator's step; placing one that has none needs only the right to add boulders.
  const adds=action=>action==='rockdev.boulder.add'
  assert.deepEqual(ids({id:'b',kind:'BOULDER',positioned:true},adds),[])
  assert.deepEqual(ids({id:'b',kind:'BOULDER'},adds),[])
  assert.deepEqual(ids({id:'b',kind:'BOULDER',positioned:false},adds),['reposition'])
  assert.deepEqual(ids({id:'c',kind:'CLIFF',positioned:false},adds),[])
  assert.deepEqual(ids({id:'b',kind:'BOULDER',positioned:true},action=>action==='rockdev.curate'),['edit','reposition'])
  const photos=action=>action==='rockdev.photo.add'
  assert.deepEqual(ids({id:'p',kind:'PROBLEM',parentId:'b',parentKind:'BOULDER'},photos),['photos'])
})

test('a climb attaches photographs on its rock and a closed search area cannot be searched again',()=>{
  const [,,photos]=contextualActions({id:'p',kind:'PROBLEM',parentId:'sector',parentKind:'SECTOR',rockId:'rock'},all)
  assert.equal(photos.page,'photos')
  assert.equal(photos.changes.selected,'rock')
  assert.deepEqual(ids({id:'p',kind:'PROBLEM',parentId:'sector',parentKind:'SECTOR'}),['edit','draw'])
  assert.deepEqual(ids({id:'x',kind:'SEARCH_AREA',lifecycle:'BUSTED'}),['boundary'])
  for(const action of contextualActions({id:'x',kind:'SEARCH_AREA'},all))assert.equal(action.changes.at,null)
})
