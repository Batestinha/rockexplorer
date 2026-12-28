import {assess} from './placement.mjs'
import assert from 'node:assert/strict'
const {test}=process.env.VITEST?await import('vitest'):await import('node:test')

test('a loaded location is insufficient without its rendered marker',()=>{
  const scope={sectorId:'sector',rocks:[{id:'one',point:[1,2]},{id:'two',point:null}]}
  const initial={stable:true,opening:true,zoom:15,rendered:['sector'],markers:[{id:'one'}]}
  const partial=assess(scope,[initial])
  assert.deepEqual(partial.missing,['one'])
  assert.deepEqual(partial.unplaced,['two'])
  assert.equal(partial.zoomExpansion,false)
  assert.deepEqual(assess(scope,[initial,{stable:false,zoom:18,rendered:['one']}]).missing,['one'])
  const expanded=assess(scope,[initial,{stable:true,zoom:18,rendered:['one','two']}])
  assert.equal(expanded.zoomExpansion,true)
  assert.deepEqual(expanded.unexpected,['two'])
  assert.deepEqual(expanded.missing,[])
  assert.equal(expanded.sectorSeen,true)
})

test('an active outline locates the sector without creating a marker for a child',()=>{
  const scope={sectorId:'s',rocks:[{id:'one',point:null}]}
  const view={stable:true,opening:true,zoom:17,rendered:[],markers:[],activeSector:'s'}
  const result=assess(scope,[view])
  assert(result.outlineSeen && result.openingOutline)
  assert(!result.sectorSeen && !result.openingVisible)
  assert.deepEqual(result.unplaced,['one'])
  assert(!assess(scope,[{...view,activeSector:'other'}]).outlineSeen)
  assert(!assess(scope,[{...view,stable:false}]).outlineSeen)
})
