const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {displayPins} from '../src/positions.ts'

const hint={purpose:'BROWSE_ONLY',point:[-9,38],name:'Verified town'}
const region={id:'r',kind:'REGION',name:'Region',details:{regionLocality:hint}}
test('only an unlocated region with a confirmed locality gets a browsing marker',()=>{
  const rows=[region,...['AREA','SECTOR','BOULDER','CLIFF','APPROACH','PARKING','PROBLEM'].map(kind=>
    ({...region,id:kind,parentId:'r',kind}))]
  const saved=structuredClone(rows)
  assert.deepEqual(displayPins(rows).map(p=>p.id),['r'])
  assert.deepEqual(displayPins(rows)[0].display,[-9,38])
  assert.deepEqual(rows,saved)
})
test('real positions supersede locality hints and malformed hints never place anything',()=>{
  for(const override of [{geometry:{type:'Point',coordinates:[0,0]}},{extent:{}},{lifecycle:'ARCHIVED'},
      {details:{}},{details:{regionLocality:{...hint,point:[0,100]}}}]){
    assert.deepEqual(displayPins([{...region,...override}]),[])
  }
})
