import type {Item,Point} from './records'

export const placeKinds=['REGION','AREA','SECTOR','CLIFF','BOULDER'] as const
export type PlaceKind=typeof placeKinds[number]
export const pinZoom:Record<PlaceKind,number>={REGION:6,AREA:10,SECTOR:13,CLIFF:15,BOULDER:16}
export type Place=Pick<Item,'id'|'kind'|'name'|'parentId'|'geometry'|'extent'> & {lifecycle?:string;approximate?:boolean}
export interface DisplayPin {id:string;name:string;kind:PlaceKind;anchor:string;display:Point;stage?:string}

// Never write these screen positions to an Item, spatial evidence, map feature or navigation target.
function seed(id:string){
  let h=2166136261
  for(const char of id)h=Math.imul(h^char.charCodeAt(0),16777619)
  return (h>>>0)/4294967296
}
function inside([x,y]:Point,ring:Point[]){
  let result=false
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [a,b]=ring[i],[c,d]=ring[j]
    if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)result=!result
  }
  return result
}
function candidates(anchor:Place,id:string){
  const shape=anchor.extent??anchor.geometry
  if(!shape || shape.type==='LineString')return []
  const a=seed(id),b=seed(id+'-y')
  const result:Point[]=[]
  if(shape.type==='Point'){
    const [lng,lat]=shape.coordinates
    for(let i=0;i<16;i++){
      const radius=60*Math.sqrt((b+i*.381966)%1),angle=2*Math.PI*((a+i*.618034)%1)
      result.push([lng+radius*Math.cos(angle)/(111320*Math.max(.1,Math.cos(lat*Math.PI/180))),
        lat+radius*Math.sin(angle)/111320])
    }
    return result
  }
  const polygons=shape.type==='Polygon'?[shape.coordinates]:shape.coordinates
  for(const polygon of polygons){
    const [outer,...holes]=polygon
    if(!outer?.length)continue
    let west=180,east=-180,south=90,north=-90
    for(const [x,y] of outer){
      west=Math.min(west,x);east=Math.max(east,x);south=Math.min(south,y);north=Math.max(north,y)
    }
    for(let i=0;i<96 && result.length<16;i++){
      const p:Point=[west+(east-west)*((a+i*.754877666)%1),south+(north-south)*((b+i*.569840296)%1)]
      if(inside(p,outer)&&!holes.some(h=>inside(p,h)))result.push(p)
    }
    if(!result.length)result.push(outer[Math.floor(a*outer.length)])
  }
  return result
}

function arrange(places:Place[], group?: (parent:Place,item:Place)=>void):DisplayPin[]{
  const known=new Map(places.map(x=>[x.id,x]))
  const used=new Map<string,Point[]>()
  const pins:DisplayPin[]=[]
  for(const item of [...places].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)){
    if(item.geometry||item.extent||!placeKinds.includes(item.kind as PlaceKind))continue
    let parent=known.get(item.parentId??'')
    const seen=new Set([item.id])
    while(parent&&!parent.geometry&&!parent.extent&&!seen.has(parent.id)){
      seen.add(parent.id)
      parent=known.get(parent.parentId??'')
    }
    if(!parent||seen.has(parent.id)||!placeKinds.includes(parent.kind as PlaceKind))continue
    if(group&&parent.approximate&&parent.geometry?.type==='Point'){
      group(parent,item)
      continue
    }
    const points=used.get(parent.id)??[]
    let best:Point|undefined,max=-1
    for(const p of candidates(parent,item.id)){
      let nearest=Infinity
      for(const [x,y] of points)nearest=Math.min(nearest,(x-p[0])**2+(y-p[1])**2)
      if(nearest>max){best=p;max=nearest}
    }
    if(!best)continue
    points.push(best)
    used.set(parent.id,points)
    pins.push({id:item.id,name:item.name,kind:item.kind as PlaceKind,anchor:parent.id,display:best,stage:item.lifecycle})
  }
  return pins
}

// Approximate guide anchors are discovery points. Unlocated children share a
// single index at the anchor. No child is assigned a world or screen position.
export function groupAtAnchors(places:Place[]) {
  const grouped=new Map<string,{anchor:Place;members:Place[]}>()
  const pins=arrange(places,(anchor,item)=>{
    const group=grouped.get(anchor.id)??{anchor,members:[]}
    group.members.push(item)
    grouped.set(anchor.id,group)
  })
  return {pins,groups:[...grouped.values()]}
}

export function displayPins(places:Place[]):DisplayPin[]{
  return groupAtAnchors(places).pins
}
