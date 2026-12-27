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
