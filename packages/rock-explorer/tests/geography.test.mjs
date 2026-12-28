const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {groupPlaces,readRoots} from '../src/geography.ts'

const place=(id,matches)=>({id,kind:'REGION',name:'Centro',details:{matches}})
const located=(country,region)=>({
  country:{id:'country:'+country,name:country},
  region:region ? {id:'region:'+region,name:'Centro'} : null
})

test('country and subdivision totals include every root page, without merging homonyms or inventing parents',async()=>{
  const items=[place('region:1',3),place('two',2),place('three',4),place('four',1),place('five',0),place('six',7)]
  const locations=new Map([['region:1',located('Portugal',1)],['two',located('Spain',2)],
    ['three',located('Portugal',1)],['four',located('Portugal',3)],['five',located('Portugal',null)]])
  const calls=[]
  const page=await readRoots('/items?quality=2&offset=0&limit=2',async url=>{
    const params=new URL(url,'https://example.test').searchParams
    assert.equal(params.get('quality'),'2')
    const offset=Number(params.get('offset'))
    calls.push(offset)
    return {offset,total:items.length,items:items.slice(offset,offset+2),revision:'a',matches:17}
  })
  assert.deepEqual(calls,[0,2,4])
  assert.equal(page.matches,17)
  const countries=groupPlaces(page.items,locations,'en')
  assert.deepEqual(countries.map(c=>[c.name,c.matches]),[['Portugal',8],['Spain',2],[null,7]])
  assert.deepEqual(countries[0].children.map(c=>[c.name,c.matches,c.items.map(i=>i.id)]),
    [['Centro',7,['region:1','three']],['Centro',1,['four']],[null,0,['five']]])
  assert.equal(countries[2].items[0],items[5])
  assert.deepEqual(items[0],place('region:1',3))
})

test('a changing root snapshot or empty continuation never yields misleading counts',async()=>{
  for(const partial of [{items:[]},{revision:'b'},{offset:0},{total:3}]){
    let next=false
    await assert.rejects(readRoots('/items?offset=0',async()=>{
      const page={items:[place('one',1)],revision:'a',offset:0,total:2}
      if(next)return {...page,offset:1,...partial}
      next=true
      return page
    }),/changed during paging/)
  }
})

import {guideRegions} from '../src/guide-regions.ts'
import {countryFlag} from '../src/geography.ts'

test('guide coverage follows the region identity, never an ambiguous name or a replacement for a real point',()=>{
  const region={...place('32916c30-6f8d-57f5-be92-28aed476c16c',25),geometry:null}
  const other={...region,id:'other'}
  const before=structuredClone(region)
  const resolved=guideRegions([region,other])
  assert.deepEqual([...resolved],[[region.id,{country:'country:PT',region:'region:nuts:PT19'}]])
  assert.deepEqual(region,before)
  assert.equal(guideRegions([{...region,kind:'AREA'}]).size,0)
  assert.equal(guideRegions([{...region,geometry:{type:'Point',coordinates:[-9,38]}}]).size,0)
})

test('only two-letter country identifiers get national flags',()=>{
  assert.equal(countryFlag('country:PT'),'🇵🇹')
  assert.equal(countryFlag('country:ES'),'🇪🇸')
  assert.equal(countryFlag('country:JP'),'🇯🇵')
  for(const id of ['unknown','region:nuts:PT15','country:PT/unknown','country:123'])assert.equal(countryFlag(id),null)
})
