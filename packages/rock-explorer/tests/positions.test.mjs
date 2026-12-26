const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {displayPins,groupAtAnchors} from '../src/positions.ts'

const ring=(a,b)=>[[a,a],[b,a],[b,b],[a,b],[a,a]]
const sector={id:'s',kind:'SECTOR',geometry:null,extent:{type:'Polygon',coordinates:[ring(0,4),ring(1,2)]}}
const rows=[sector,...['AREA','BOULDER','CLIFF','SECTOR','ROUTE','PROBLEM','PARKING','APPROACH'].map(kind=>
  ({kind,id:kind.toLowerCase(),name:kind,parentId:'s',geometry:null,extent:null}))]
test('display pins stay in the footprint and never mutate a place or become access geometry',()=>{
 const original=structuredClone(rows)
 const pins=displayPins(rows)
 assert.equal(pins.length,4)
 assert.deepEqual(pins,displayPins([...rows].reverse()))
 assert.equal(new Set(pins.map(p=>p.display.toString())).size,4)
 for(const {display:[x,y]} of pins){
   assert(x>=0&&x<=4&&y>=0&&y<=4)
   assert(!(x>1&&x<2&&y>1&&y<2))
 }
 assert.deepEqual(rows,original)
})
test('unanchored places stay unplaced, known geometry wins and cycles stop',()=>{
 const rock={id:'r',kind:'BOULDER',parentId:'holder'}
 const holder={id:'holder',kind:'SECTOR',parentId:'s'}
 assert.deepEqual(displayPins([rock,holder]),[])
 assert.deepEqual(displayPins([rock,{...holder,parentId:'r'}]),[])
 const anchored={...sector,extent:null,geometry:{type:'Point',coordinates:[0,0]}}
 assert.equal(displayPins([rock,holder,anchored]).find(p=>p.id==='r').anchor,'s')
 assert.deepEqual(displayPins([anchored,{...rock,parentId:'s',geometry:anchored.geometry}]),[])
})
test('a generated sector returned by browse can anchor a real unlocated boulder',()=>{
 const source={...sector,context:true}
 const [pin]=displayPins([source,{kind:'BOULDER',id:'b',parentId:'s',name:'D'}])
 assert.equal(pin.anchor,'s')
 assert.equal(pin.id,'b')
})
test('approximate points never scatter individual unlocated children',()=>{
 const area={id:'a',kind:'AREA',approximate:true,geometry:{type:'Point',coordinates:[1,2]}}
 const one={id:'s',kind:'SECTOR',parentId:'a'}
 const two={id:'b',kind:'BOULDER',parentId:'s'}
 const located={...two,id:'placed',geometry:area.geometry}
 const input=[one,area,two,located]
 assert.deepEqual(groupAtAnchors(input),{pins:[],groups:[{anchor:area,members:[two,one]}]})
 assert.deepEqual(displayPins(input),[])
})
