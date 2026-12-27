const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {selectAccess,remnants} from './guide-access-selection.mjs'

const path=()=>({record:{kind:'PATH_SEGMENT',visibility:'PUBLIC',media:[]},contributions:[{key:'rocksuite:segment'}]})
const walk=(segments,human=false)=>({record:{kind:'APPROACH',segmentIds:segments,visibility:'PUBLIC',media:[]},
 createdByHuman:human,contributions:human?[]:[{key:'source_access:guide'}]})

test('retain manual connectors, shared segments and unrelated trails',()=>{
 const rows=new Map([['manual',walk(['connector','shared'],true)],['imported',walk(['shared','only'])],
  ['connector',path()],['shared',path()],['only',path()],['trail',path()],[remnants[0],path()]])
 const {reasons,protectedPaths}=selectAccess(rows)
 assert.deepEqual([...reasons],[['imported','import'],['only','support'],[remnants[0],'remnant']])
 assert.deepEqual([...protectedPaths],['connector','shared'])
})
test('fail on changes to detached segments and missing paths',()=>{
 assert.throws(()=>selectAccess(new Map([['manual',walk([remnants[0]],true)],[remnants[0],path()]])))
 assert.throws(()=>selectAccess(new Map([['bad',walk(['missing'])]])))
})
test('fail closed on any protected work or unknown source',()=>{
 for(const patch of [{createdByHuman:true},{pendingUpdate:{}},{confirmations:[{}]},{contributions:[{key:'unknown'}]}]){
  assert.throws(()=>selectAccess(new Map([['a',walk(['s'])],['s',{...path(),...patch}]])))
 }
})
