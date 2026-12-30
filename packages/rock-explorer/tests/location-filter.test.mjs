const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {locationOptions,matchLocation,selectedIds,selectedLocations} from '../src/location-filter.ts'

const pt={country:{id:'country:PT',name:'Portugal'},region:{id:'region:nuts:PT1A',name:'Grande Lisboa'}}
const es={country:{id:'country:ES',name:'Spain'},region:{id:'region:nuts:ES24',name:'Aragón'}}
const assignments=new Map([['pt',pt],['es',es]])
const region={id:'pt',name:'Sintra',kind:'REGION'}
const foreign={id:'es',name:'Albarracín',kind:'REGION'}
const area={id:'a',name:'Falésia',kind:'AREA',path:[region]}
const north={id:'s',name:'Norte',kind:'SECTOR',path:[region,area]}
const other={id:'s,2',name:'Norte',kind:'SECTOR',path:[foreign]}
const climb={id:'climb',kind:'ROUTE',path:[foreign,other],geometry:null}
const rows=[region,area,north,foreign,other,climb,{id:'gym',kind:'CLIMBING_FACILITY',path:[region]},{id:'unknown',kind:'AREA'}]

test('a country and a foreign sector include descendants once, without the foreign parent or neighbours',()=>{
  const params=new URLSearchParams({countries:'["country:PT"]',sectors:'["s,2","s","s,2"]'})
  const ids=selectedLocations(new URLSearchParams(params.toString()))
  assert.equal(ids.size,3)
  assert.deepEqual(rows.filter(row=>matchLocation(row,ids,assignments)).map(r=>r.id),['pt','a','s','s,2','climb','gym'])
})
test('unlocated descendants inherit any selected level, including the reviewed subdivision',()=>{
  const route={id:'x',kind:'ROUTE',path:[region,area,north],geometry:null}
  for(const id of ['country:PT','region:nuts:PT1A','pt','a','s']){
    assert.ok(matchLocation(route,new Set([id]),assignments),id)
    assert.ok(!matchLocation(climb,new Set([id]),assignments),id)
  }
  assert.ok(!matchLocation(route,new Set(['retired']),assignments))
})
test('picker uses stable ids, disambiguates names and deduplicates country choices',()=>{
  const sectors=locationOptions([north,other],assignments,'en','sectors')
  assert.equal(sectors.length,2)
  assert.equal(sectors.find(s=>s.id==='s').label,'Norte · Falésia')
  assert.match(sectors.find(s=>s.id==='s').context,/Portugal.*Sintra.*Falésia/)
  assert.match(sectors.find(s=>s.id==='s,2').label,/Norte.*Albarracín/)
  assert.deepEqual(locationOptions(rows,assignments,'en','countries').map(c=>c.id),['country:PT','country:ES'])
  assert.deepEqual(locationOptions(rows,assignments,'en','subdivisions').map(c=>c.name),['Aragón','Grande Lisboa'])
  assert.deepEqual(selectedIds(new URLSearchParams({areas:'bad'}),'areas'),[])
  assert.deepEqual(selectedIds(new URLSearchParams({areas:'["one","two",null,"one",false]'}),'areas'),['one','two'])
})
