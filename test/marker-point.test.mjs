import assert from 'node:assert/strict'
import {coincidentPlaceMarkers} from '../src/map/marker-point.ts'
const {test}=process.env.VITEST?await import('vitest'):await import('node:test')

const place=(id,markerPoint,extra={})=>({
  id,kind:'PLACE',marker:true,geometry:{type:'Point',coordinates:[-9,38]},
  properties:{markerPoint,...extra}
})
const area=place('area',[-9,38],{groupOffset:[0,0],horizontalUncertaintyMetres:240})
const sector=place('sector','[-9, 38.0]',{groupOffset:'[0,0]',horizontalUncertaintyMetres:70})

test('only the exact rendered anchors matter, independent of uncertainty and tile rounding',()=>{
  const rounded={...sector,geometry:{type:'Point',coordinates:[-9.00001,38.00001]}}
  assert.equal(coincidentPlaceMarkers([area,rounded]),true)
  assert.equal(coincidentPlaceMarkers([sector,area,place('third','[-9,38]')]),true)
  for(const other of [[-9.000000001,38],[-9,38.000000001]]){
    assert.equal(coincidentPlaceMarkers([area,sector,place('third',other)]),false)
  }
})

test('identical tile geometry cannot supply missing or malformed anchors',()=>{
  for(const raw of [undefined,null,'broken','null','[null,38]',[],[-9],[-9,38,0],['-9',38],
    [NaN,38],[-9,Infinity],[181,38],[-9,91],Array(2)]){
    assert.equal(coincidentPlaceMarkers([place('a',raw),place('b',raw)]),false)
    assert.equal(coincidentPlaceMarkers([area,place('b',raw)]),false)
  }
})

test('keep ordinary behavior for shifted markers, mixed objects, footprints and paths',()=>{
  assert.equal(coincidentPlaceMarkers([]),false)
  assert.equal(coincidentPlaceMarkers([area]),false)
  for(const hit of [
    place('b',[-9,38],{shifted:true}),place('b',[-9,38],{groupOffset:'[4,0]'}),
    place('b',[-9,38],{offset:[0,-2]}),place('b',[-9,38],{groupOffset:'broken'}),
    {...sector,kind:'PARKING'},{...sector,marker:false},{...sector,properties:undefined},
    {...sector,geometry:{type:'Polygon',coordinates:[[[-9,38],[-8,38],[-8,39],[-9,38]]]}},
    {...sector,geometry:{type:'LineString',coordinates:[[-9,38],[-8,39]]}}
  ])assert.equal(coincidentPlaceMarkers([area,hit]),false)
})
