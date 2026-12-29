import type {Item,Point} from './records'

export const placeKinds=['REGION','AREA','SECTOR','CLIFF','BOULDER'] as const
export type PlaceKind=typeof placeKinds[number]
export const pinZoom:Partial<Record<PlaceKind,number>>={CLIFF:15,BOULDER:16}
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

// Display coordinates belong to the nearest located ancestor. Visibility follows
// the actual parent chain, including intermediate areas with no position.
export function displayLevel(places:readonly Place[],eligible:(place:Place)=>boolean,open:(place:Place)=>boolean) {
  const byId=new Map(places.map(place=>[place.id,place]))
  const expanded=new Map<string,boolean>()
  function through(id:string):boolean {
    if(expanded.has(id))return expanded.get(id)!
    expanded.set(id,false) // A cycle cannot make itself visible.
    const place=byId.get(id)
    if(!place || !open(place))return false
    const visible=!place.parentId || !byId.has(place.parentId) || through(place.parentId)
    expanded.set(id,visible)
    return visible
  }
  const visible=new Set<string>(),parents=new Set<string>()
  for(const place of places){
    if(!place.parentId || !byId.has(place.parentId) || !eligible(place) || !through(place.parentId))continue
    parents.add(place.parentId)
    if(!place.geometry&&!place.extent)visible.add(place.id)
  }
  for(const id of parents)visible.delete(id)
  return visible
}

export function displayPins(places:Place[]):DisplayPin[]{
  return groupAtAnchors(places).pins
}

/** Pins whose markers would overlap stand as one counted marker, like every other marker on the map: the group parts
 * at the first zoom where its members no longer touch. `partition` is the shared map's collision rule
 * (marker-collapse collisionPartitions), handed in so this file stays free of the renderer. */
// These buttons keep a 44px target and 2px outline even when the artwork inside scales.
export const PIN_FOOTPRINT_PIXELS=48
export type PinPartition=<T>(items:readonly T[],zoom:number,at:(item:T)=>{point:Point;footprint:number})=>T[][]
export interface PinGroup<T extends {id:string;display:Point}=DisplayPin> {key:string;point:Point;pins:T[];splitZoom:number|null}
export function pinGroups<T extends {id:string;display:Point}>(pins:readonly T[],zoom:number,partition:PinPartition,maximumZoom=22,bucket?:(pin:T)=>string|null):PinGroup<T>[]{
  if(bucket){
    const classes=new Map<string,T[]>()
    for(const pin of pins){
      const key=bucket(pin)??pin.id
      const list=classes.get(key)??[]
      list.push(pin)
      classes.set(key,list)
    }
    return [...classes.values()].flatMap(list=>pinGroups(list,zoom,partition,maximumZoom)).sort((a,b)=>a.key.localeCompare(b.key))
  }
  const at=(pin:T)=>({point:pin.display,footprint:PIN_FOOTPRINT_PIXELS})
  return partition(pins,zoom,at).map(members=>{
    const sorted=[...members].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0),first=sorted[0]!
    if(sorted.length===1)return {key:first.id,point:first.display,pins:sorted,splitZoom:null}
    let splitZoom:number|null=null
    for(let next=Math.floor(zoom)+1;next<=maximumZoom;next++)if(partition(sorted,next,at).length>1){splitZoom=next;break}
    return {key:'group:'+first.id+':'+sorted.length,pins:sorted,splitZoom,
      point:[sorted.reduce((sum,pin)=>sum+pin.display[0],0)/sorted.length,sorted.reduce((sum,pin)=>sum+pin.display[1],0)/sorted.length] as Point}
  }).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0)
}

// A bounds query omits every ancestor without geometry. Restore the authorized
// records, including the path to the stable representative of each such branch.
// Never copy the representative's coordinates onto the record.
export function viewportBranches<T extends {id:string;parentId?:string|null;kind:string;geometry?:unknown;extent?:unknown}>(
  items:T[], inventory:readonly T[], anchors:ReadonlyMap<string,{id:string}>
):T[]{
  const source=new Map(inventory.map(p=>[p.id,p]))
  const rows=new Map(items.map(p=>[p.id,p]))
  // Map iteration includes additions. Visit each ancestor or representative
  // once, including when a partial page arrives in reverse order.
  for(const item of rows.values()){
    const parent=item.parentId&&source.get(item.parentId)
    if(parent&&['REGION','AREA','SECTOR'].includes(parent.kind)&&!rows.has(parent.id))rows.set(parent.id,parent)
    const anchor=anchors.get(item.id)
    const child=anchor&&source.get(anchor.id)
    if(child&&!rows.has(child.id))rows.set(child.id,child)
  }
  // Existing dotted markers for branches with no positioned descendants
  // still need their immediate parent so the shared open/close rule applies.
  for(const kind of ['AREA','SECTOR'])for(const row of inventory)
    if(row.kind===kind&&!row.geometry&&!row.extent&&row.parentId&&rows.has(row.parentId)&&!rows.has(row.id)&&!anchors.has(row.id))
      rows.set(row.id,row)
  return [...rows.values()]
}

// A bounded read can return a child before the membership read resolves.
// Only require parents explicitly listed on the authorized path. An explicit
// omission in the catalogue is different from a partial viewport response.
export function completeBranches<T extends {id:string;kind:string;path?:readonly {id:string;kind:string}[]}>(
  items:T[]
):T[]{
  const ids=new Set(items.map(p=>p.id))
  return items.filter(row=>!placeKinds.includes(row.kind as PlaceKind)||!row.path?.some(part=>
    ['REGION','AREA','SECTOR'].includes(part.kind)&&!ids.has(part.id)))
}
