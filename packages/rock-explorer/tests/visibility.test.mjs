const { test } = process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {browsePath,matchesProblemFilter} from '../src/visibility.ts'

test('the development grant decides boulder visibility before pagination, including old bookmarks',()=>{
  for(const endpoint of ['map','items'])for(const development of [false,true]){
    const original=new URLSearchParams({mode:'TREE',offset:'36',hideEmptyBoulders:String(development)})
    const request=new URL(browsePath(endpoint,original,{development}),'https://test.invalid')
    assert.deepEqual(request.searchParams.getAll('hideEmptyBoulders'),[String(!development)])
    assert.equal(request.searchParams.get('mode'),'TREE')
    assert.equal(request.searchParams.get('offset'),'36')
    assert.equal(original.get('hideEmptyBoulders'),String(development))
  }
})

test('boulder visibility follows problems, never development stage',()=>{
  for(const lifecycle of ['DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED']){
    const b={kind:'BOULDER',lifecycle}
    assert.equal(matchesProblemFilter({...b,hasProblems:true}),true)
    assert.equal(matchesProblemFilter({...b,hasProblems:false}),false)
    assert.equal(matchesProblemFilter({...b,view:{counts:{problems:1}}}),true)
    assert.equal(matchesProblemFilter({...b,view:{counts:{problems:0}}}),false)
    assert.equal(matchesProblemFilter({kind:'SECTOR',lifecycle,hasProblems:false}),true)
  }
})

test('browsing leaves machine-made places out of lists, never off a record\'s own page or the map',()=>{
  const browse=(endpoint,query)=>new URL(browsePath(endpoint,new URLSearchParams(query),{development:true}),'https://test.invalid').searchParams.get('browse')
  assert.equal(browse('items',{mode:'TREE'}),'true')
  assert.equal(browse('items',{related:'sector'}),null)
  assert.equal(browse('map',{mode:'FLAT'}),null)
})
