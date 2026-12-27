import {describe,it,expect} from 'vitest'
import {PinLayout,footprint,discoveryFootprint,hitsPin} from '../src/map/marker-layout.js'
import {badgeSlots} from '../src/map/marker-badges.js'
import {clusterClass,collisionPartitions} from '../src/map/marker-collapse.js'
import {buildMapNodesV1,type HierarchyPlace} from '../src/map/hierarchy.js'
import {groupArtwork} from '../src/map/group-artwork.js'

describe('pin layout',()=>{
  it('keeps each role in a fixed quadrant with a completely clear 40-unit face',()=>{
    expect(Object.values(badgeSlots).map(b=>[Math.sign(b.cx-20),Math.sign(b.cy-20)])).toEqual([[1,-1],[-1,-1],[-1,1],[1,1]])
    for(const count of ['1','22','999','1.2k','~1.2k']){
      const [, ...badges]=footprint({size:40,count,development:true,status:true,discipline:true})
      for(const b of badges)expect(Math.hypot(b.x,b.y)-b.radius).toBeGreaterThan(20)
    }
  })
  it('reserves the lead badge and lets a tap on either badge reach its marker',()=>{
    const map={getZoom:()=>13,project:()=>({x:100,y:100})} as Parameters<typeof hitsPin>[0]
    const geometry={type:'Point' as const,coordinates:[0,0]}
    for(const props of [{},{members:'["a","b"]',label:'2'}]){
      const properties={...props,artwork:'MACHINE_CLIFF'}
      const layout=new PinLayout(300,300)
      layout.reserve({x:100,y:100},discoveryFootprint(properties,13))
      expect(layout.reserve({x:64,y:64},{size:32})).not.toEqual([0,0])
      expect(hitsPin(map,[78,78],{properties,geometry},0)).toBe(true)
      expect(hitsPin(map,[123,78],{properties,geometry},0)).toBe('members' in props)
      for(const other of [props,{...props,artwork:'LEAD'}])
        expect(hitsPin(map,[78,78],{properties:other,geometry},0)).toBe(false)
    }
  })
  it('reserves the count even where two bare pins would fit',()=>{
    const layout=new PinLayout(360,640)
    layout.reserve({x:100,y:120},{size:40,count:'999'})
    expect(layout.reserve({x:148,y:100},{size:40})).not.toEqual([0,0])
    expect(layout.reserve({x:52,y:100},{size:40})).toEqual([0,0])
  })
  it('separates every level and gyms, mixes rocks and keeps a selection out of the count',()=>{
    const kinds=['REGION','AREA','SECTOR','CLIMBING_FACILITY','BOULDER','CLIFF','BOULDER'] as const
    const places:HierarchyPlace[]=kinds.map((kind,i)=>({kind,name:kind,placeId:String(i),parentPlaceId:null,location:{coordinates:[0,0]},labelPoint:{coordinates:[0,0]}}))
    const nodes=buildMapNodesV1(places,17,undefined,undefined,{selectedId:'6'})
    expect(nodes).toHaveLength(6)
    expect(nodes.find(n=>n.key==='place:6')?.kind).toBe('PLACE')
    const group=nodes.find(n=>n.kind==='COUNT_GROUP')!
    expect(groupArtwork(group.children.map(c=>c.kind))).toBe('ROCKS')
    expect(group.immediateMemberCount).toBe(2)
    expect(clusterClass('PARKING')).toBeNull()
  })
  it('covers a long chain once without swallowing the coast',()=>{
    const points=Array.from({length:60},(_,i)=>i)
    const partition=(ids:number[])=>collisionPartitions(ids,10,i=>({point:[i*.018,38],footprint:40}))
    const groups=partition(points)
    expect(groups.flat()).toEqual(points)
    expect(groups.every(g=>g.length<=2)).toBe(true)
    expect(partition([...points].reverse())).toEqual(groups)
  })
})
