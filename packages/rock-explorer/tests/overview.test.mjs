const {test}=process.env.VITEST?await import('vitest'):await import('node:test')
import assert from 'node:assert/strict'
// Vitest runs against this repository. The assembled app supplies its own map alias.
const mapModule=name=>process.env.VITEST
  ?import(`../../../src/map/${name}.ts`)
  :import(`@topomare/rockexplorer/map/${name}`)
const {PinLayout}=await mapModule('marker-layout')
const {discoveryNodes}=await mapModule('marker-collapse')

test('overlapping discovery labels leave room for the place at the viewport edge',()=>{
  const place={x:15,y:60,radius:19}
  const layout=new PinLayout(240,140)
  layout.reserve(place,{size:38},0)
  for(const radius of [18,13,8]){
    const [dx,dy]=layout.reserve(place,{size:radius*2},48)
    assert.ok(place.x+dx>=radius&&place.y+dy>=radius)
    assert.ok(Math.hypot(dx,dy)>=place.radius+radius+4)
    assert.ok(Math.hypot(dx,dy)<=49)
  }
  assert.deepEqual(layout.reserve({x:200,y:90},{size:28}),[0,0])
})

test('coastal chains have bounded groups, stable membership and all 500 leads exactly once',()=>{
  const items=Array.from({length:500},(_,i)=>({key:String(i),point:[-9+i%50*.012,38],family:'CANDIDATE',weight:1}))
  const groups=discoveryNodes(items,10,{leadOverview:true})
  assert.deepEqual(groups,discoveryNodes([...items].reverse(),10,{leadOverview:true}))
  assert.ok(groups.length>=5&&groups.length<20)
  assert.deepEqual(groups.flatMap(g=>g.itemKeys).sort(),items.map(i=>i.key).sort())
  assert.equal(groups.reduce((sum,g)=>sum+g.count,0),500)
  assert.ok(groups.every(g=>g.nextExpansionZoom>10))
  assert.deepEqual(discoveryNodes(items,14,{leadOverview:true}),discoveryNodes(items,14))
})

test('place reservations use the latest data even while workers still have the old tiles',async()=>{
  const {mapSourceFeatures,setMapSourceData}=await mapModule('source-data')
  const source={setData(){}}
  const place={type:'Feature',geometry:{type:'Point',coordinates:[-9,38]},properties:{}}
  assert.deepEqual(mapSourceFeatures(source),[])
  setMapSourceData(source,{type:'FeatureCollection',features:[place]})
  assert.deepEqual(mapSourceFeatures(source),[place])
  setMapSourceData(source,{type:'FeatureCollection',features:[]})
  assert.deepEqual(mapSourceFeatures(source),[])
})

test('a layer that redraws is handed to the map only when its content differs',async()=>{
  const {setMapSourceData}=await mapModule('source-data')
  const sent=[],source={setData(data){sent.push(data)}}
  const shape=()=>({type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[-9,38]},properties:{id:'a'}}]})
  assert.equal(setMapSourceData(source,shape()),true)
  // Every style event redraws the exploration layers with freshly built, equal collections: nothing goes to the worker.
  for(let i=0;i<5;i++)assert.equal(setMapSourceData(source,shape()),false)
  assert.equal(sent.length,1)
  assert.equal(setMapSourceData(source,{type:'FeatureCollection',features:[]}),true)
  assert.equal(sent.length,2)
  // A style that was replaced makes its sources anew; the new one holds nothing and is filled again.
  const renewed={setData(data){sent.push(data)}}
  assert.equal(setMapSourceData(renewed,{type:'FeatureCollection',features:[]}),true)
  assert.equal(setMapSourceData(undefined,shape()),false)
  assert.equal(sent.length,3)
})

test('pins keep their side through fractional zoom and pan, scoped to the map and layer',()=>{
  const map={}
  const redraw=(view,x,size,key)=>{
    const layout=new PinLayout(300,300,view)
    const point={x,y:150}
    layout.reserve(point,{size:40},0)
    return layout.reserve(point,{size},48,key)
  }
  const first=redraw(map,275,40,'lead:1')
  assert.ok(first[0]<=5&&Math.abs(first[1])>=44)
  for(const size of [40.1,40.5,39.9,40]){
    assert.deepEqual(redraw(map,150.25,size,'lead:1'),first)
  }
  assert.deepEqual(redraw({},150,40,'lead:1'),[48,0])
  assert.deepEqual(redraw(map,150,40,'search:1'),[48,0])
  // A new obstruction invalidates the remembered side.
  const layout=new PinLayout(300,300,map)
  layout.reserve({x:150,y:150},{size:40},0)
  layout.reserve({x:150+first[0],y:150+first[1]},{size:40},0)
  const [dx,dy]=layout.reserve({x:150,y:150},{size:40},48,'lead:1')
  assert.ok(Math.hypot(dx,dy)>=44&&Math.hypot(dx-first[0],dy-first[1])>=44)
})

test('pins move back toward their anchor without oscillating at the clearance threshold',()=>{
  const map={}
  const redraw=distance=>{
    const layout=new PinLayout(300,300,map)
    layout.reserve({x:100,y:100},{size:40},0)
    return layout.reserve({x:100+distance,y:100},{size:40},48,'place:1')
  }
  assert.deepEqual(redraw(0),[48,0])
  assert.deepEqual(redraw(30),[18,0])
  for(const distance of [43.9,44.1,43.99,44.01])assert.deepEqual(redraw(distance),[6,0])
  assert.deepEqual(redraw(48),[0,0])
  assert.deepEqual(redraw(44.1),[0,0])
})

test('a tile replacement keeps the exact pin point for drawing and taps',async()=>{
  const {markerPoint,hitsPin,placeLayout}=await mapModule('marker-layout')
  const map={getZoom:()=>12,project:([x,y])=>({x,y}),getContainer:()=>({clientWidth:300,clientHeight:300})}
  const pin=id=>({type:'Feature',id,geometry:{type:'Point',coordinates:[100.25,100.5]},
    properties:{nodeKey:id,nodeKind:'PLACE',kind:'REGION'}})
  const a=pin('a'),b=pin('b')
  placeLayout(map,{type:'FeatureCollection',features:[b,a]})
  assert.equal(b.properties.shifted,true)
  const hit={geometry:{type:'Point',coordinates:[99,100]},properties:{...b.properties,
    markerPoint:JSON.stringify(b.properties.markerPoint),groupOffset:JSON.stringify(b.properties.groupOffset)}}
  assert.deepEqual(markerPoint(hit.geometry,hit.properties.markerPoint),[100.25,100.5])
  assert.equal(hitsPin(map,[167.25,100.5],hit,0),true)
  assert.equal(hitsPin(map,[100.25,100.5],hit,0),false)
  // Zoom has advanced while the previous tile is still on screen. The
  // face grows from 38.7px to 44px around the same 48px displacement.
  map.getZoom=()=>15
  assert.equal(hitsPin(map,[127,100.5],hit,0),true)
  assert.equal(hitsPin(map,[172,100.5],hit,0),false)
  b.properties.selected=true
  placeLayout(map,{type:'FeatureCollection',features:[a,b]})
  assert.deepEqual(b.properties.groupOffset,[0,0])
  assert.equal(b.properties.shifted,false)
  assert.deepEqual(b.geometry.coordinates,[100.25,100.5])
})
