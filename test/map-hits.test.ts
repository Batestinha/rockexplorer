import {describe,expect,it} from 'vitest'
import {collectMapHits,preferMarkerHits,type MapHit} from '../src/map/map-hits.js'
import {hitsPin} from '../src/map/marker-layout.js'

const place=(id:string,extra:Partial<MapHit>={}):MapHit=>({key:'place:'+id,id,name:id,kind:'PLACE',objectType:'SECTOR',geometry:{type:'Point',coordinates:[0,0]},...extra})
const road:MapHit={key:'osm:way:1',id:'1',name:'Road',kind:'ROAD',objectType:'ROAD',geometry:{type:'LineString',coordinates:[[0,0],[1,1]]}}

describe('what a click on the map offers',()=>{
  it('opens the marker that was clicked although the name of a neighbour lies across it',()=>{
    const hits=[place('neighbour',{label:true}),place('clicked',{marker:true}),road]
    expect(preferMarkerHits(collectMapHits(hits)).hits.map(hit=>hit.id)).toEqual(['clicked'])
  })
  it('still asks where two markers themselves were reached',()=>{
    const hits=[place('a',{marker:true}),place('b',{marker:true}),place('named',{label:true})]
    expect(preferMarkerHits(collectMapHits(hits)).hits.map(hit=>hit.id)).toEqual(['a','b'])
  })
  it('opens a place by its name where no marker was reached, ahead of the road under it',()=>{
    expect(preferMarkerHits(collectMapHits([road,place('named',{label:true})])).hits.map(hit=>hit.id)).toEqual(['named'])
    expect(preferMarkerHits(collectMapHits([road])).hits.map(hit=>hit.id)).toEqual(['1'])
  })
  it('counts a place as a marker when its name and its marker were both reached, in either order',()=>{
    for(const hits of [[place('a',{label:true}),place('a',{marker:true})],[place('a',{marker:true}),place('a',{label:true})]]){
      const [hit]=collectMapHits(hits).hits
      expect(hit).toMatchObject({id:'a',marker:true});expect(hit?.label).toBeUndefined()
    }
  })
  it('tells a click on a marker from a click on the name beneath it',()=>{
    // The name sits some 40 px under its marker: a click there reaches the name, not the marker.
    const map={getZoom:()=>14,project:()=>({x:200,y:200})} as Parameters<typeof hitsPin>[0]
    const feature={properties:{nodeKind:'PLACE',kind:'SECTOR'},geometry:{type:'Point' as const,coordinates:[0,0]}}
    expect(hitsPin(map,[200,200],feature,9)).toBe(true)
    expect(hitsPin(map,[214,212],feature,9)).toBe(true)
    expect(hitsPin(map,[200,248],feature,9)).toBe(false)
    expect(hitsPin(map,[200,270],feature,9)).toBe(false)
  })
})
