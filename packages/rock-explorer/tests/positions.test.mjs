const {test}=process.env.VITEST ? await import('vitest') : await import('node:test')
import assert from 'node:assert/strict'
import {displayLevel,displayPins,groupAtAnchors} from '../src/positions.ts'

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

// The shared map's rule in small: two markers touch when their centres are closer than a footprint on screen.
const touching=(items,zoom,at)=>{
 const xy=items.map(item=>{const {point}=at(item),scale=512*2**zoom,lat=point[1]*Math.PI/180
  return [(point[0]+180)/360*scale,(1-Math.log(Math.tan(lat)+1/Math.cos(lat))/Math.PI)/2*scale]})
 const parent=items.map((_,i)=>i),root=i=>parent[i]===i?i:parent[i]=root(parent[i])
 items.forEach((a,i)=>items.forEach((b,j)=>{if(j<i&&Math.abs(xy[i][0]-xy[j][0])<at(a).footprint&&Math.abs(xy[i][1]-xy[j][1])<at(a).footprint)parent[root(i)]=root(j)}))
 const groups=new Map();items.forEach((item,i)=>groups.set(root(i),[...(groups.get(root(i))??[]),item]));return [...groups.values()]
}
test('pins that would overlap stand as one counted group that parts when zoomed in',async()=>{
 const {pinGroups}=await import('../src/positions.ts')
 const pin=(id,lng,lat)=>({id,name:id,kind:'SECTOR',anchor:'a',display:[lng,lat]})
 const pins=[pin('a',-9,39),pin('b',-9.0004,39),pin('c',-8.5,39.4)]
 const far=pinGroups(pins,4,touching)
 assert.deepEqual(far.map(g=>g.pins.map(p=>p.id)),[['a','b','c']])
 assert.equal(far[0].splitZoom,7)
 const near=pinGroups(pins,12,touching)
 assert.deepEqual(near.map(g=>g.pins.map(p=>p.id)).sort(),[['a','b'],['c']])
 const pair=near.find(g=>g.pins.length===2)
 assert.ok(pair.splitZoom>12&&pair.splitZoom<=22)
 assert.deepEqual(pinGroups(pins,pair.splitZoom,touching).map(g=>g.pins.length),[1,1,1])
 // The same pins in another order give the same groups.
 assert.deepEqual(pinGroups([...pins].reverse(),12,touching),near)
 // Pins on one spot never part: the group says so.
 assert.equal(pinGroups([pin('a',1,1),pin('b',1,1)],21,touching)[0].splitZoom,null)
})

test('dotted areas and sectors follow immediate parents, even when they share one region anchor',()=>{
  const region={id:'region',kind:'REGION',geometry:{type:'Point',coordinates:[-9,38]}}
  const area={id:'area',kind:'AREA',parentId:'region'}
  const sector={id:'sector',kind:'SECTOR',parentId:'area'}
  const sibling={id:'sibling',kind:'SECTOR',parentId:'region'}
  const rows=[sector,region,sibling,area]
  const visible=(open,hidden=[])=>[...displayLevel(rows,p=>!hidden.includes(p.id),p=>open.includes(p.id))].sort()
  assert.deepEqual(visible(['area']),[])
  assert.deepEqual(visible(['region']),['area','sibling'])
  assert.deepEqual(visible(['region','area']),['sector','sibling'])
  assert.deepEqual(visible(['region','area'],['sector']),['area','sibling'])
  assert.deepEqual(visible([]),[])
  assert.deepEqual(groupAtAnchors(rows).pins.map(pin=>pin.anchor),['region','region','region'])
  assert.deepEqual(groupAtAnchors([sector,{...region,approximate:true},area]).groups[0].members.map(m=>m.id),['area','sector'])
})
test('unlocated branches with missing or cyclic parents cannot expose dotted pins',()=>{
  const rows=[{id:'one',parentId:'two'},{id:'two',parentId:'one'},{id:'orphan',parentId:'missing'}]
  assert.deepEqual([...displayLevel(rows,()=>true,()=>true)],[])
})

test('a viewport restores the real ancestors and stable display child before showing its branch',async()=>{
  const {viewportBranches,completeBranches}=await import('../src/positions.ts')
  const region={id:'r',kind:'REGION',parentId:null,geometry:null}
  const area={id:'a',kind:'AREA',parentId:'r',geometry:null}
  const sector={id:'s',kind:'SECTOR',parentId:'a',geometry:{type:'Point',coordinates:[-9,38]},path:[region,area]}
  const sibling={...sector,id:'other'}
  const other={...region,id:'foreign'}
  const input=[area,region,sector,other,sibling],before=structuredClone(input)
  assert.deepEqual(completeBranches([sector]),[])
  const full=viewportBranches([sector],input,new Map([['r',{id:'other'}]]))
  assert.deepEqual(completeBranches(full).map(x=>x.id).sort(),['a','other','r','s'])
  assert.deepEqual(input,before)
  assert.deepEqual(completeBranches([{...sector,path:[]}]).map(p=>p.id),['s'])
})
