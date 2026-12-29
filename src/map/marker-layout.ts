import {MARKER_IMAGE_CSS_PIXELS} from './place-artwork.js'
import {badgeSlots,countBox,leadBadgeSlot} from './marker-badges.js'
import {markerDisplaySize,OPPORTUNITY_SCALE} from './marker-sizes.js'
import {compactCount} from './group-artwork.js'

export type Slot={x:number;y:number;radius:number}
type Position={x:number;y:number}
type Pin={size:number;radius?:number;count?:string;development?:boolean;status?:boolean;lead?:boolean;discipline?:boolean}

// Circle proxies for the face, the two ends of a count pill and each occupied
// slot. Don't charge every pin for the transparent part of its sprite.
export function footprint(pin:Pin):Slot[]{
  const scale=pin.size/40
  const circles=[{x:0,y:0,radius:pin.radius??pin.size/2}]
  for(const key of ['status','development','discipline'] as const){
    if(!pin[key])continue
    const {cx,cy,r}=badgeSlots[key]
    circles.push({x:(cx-20)*scale,y:(cy-20)*scale,radius:(r+1)*scale})
  }
  if(pin.lead){
    const {cx,cy,r}=leadBadgeSlot
    circles.push({x:(cx-20)*scale,y:(cy-20)*scale,radius:(r+1)*scale})
  }
  if(pin.count){
    const box=countBox(pin.count),length=box.width-2*box.r
    const segments=Math.ceil(length/box.r)
    for(let i=0;i<=segments;i++){
      const delta=segments?length*i/segments:0
      circles.push({x:(box.x+box.r+delta-20)*scale,y:(box.y+box.r-20)*scale,radius:(box.r+2)*scale})
    }
  }
  return circles
}
type Offset=[number,number]
const origin:Offset=[0,0]
const offsets:Offset[]=[origin]
const inward=new Map<Offset,Offset[]>()
const rays=Array.from({length:16},()=>[origin])
for(let d=6;d<=78;d+=6)for(const [i,ray] of rays.entries()){
  const a=i*2*Math.PI/rays.length
  const offset:Offset=[Math.round(d*Math.cos(a)),Math.round(d*Math.sin(a))]
  offsets.push(offset)
  inward.set(offset,[...ray])
  ray.push(offset)
}

// Keep only displaced positions in CSS pixels relative to the anchor. Every
// pass still has a fresh collision grid, including after a layer is hidden.
const placements=new WeakMap<object,Map<string,Offset>>()
const nearest=new Map<Offset,Offset[]>()
function alternatives(previous:Offset){
  let ordered=nearest.get(previous)
  if(!ordered){
    const distance=([x,y]:Offset)=>(x-previous[0])**2+(y-previous[1])**2
    ordered=[...offsets].sort((a,b)=>distance(a)-distance(b))
    nearest.set(previous,ordered)
  }
  return ordered
}

export class PinLayout{
  private cells=new Map<string,Slot[]>()
  private readonly width:number
  private readonly height:number
  private readonly history?:Map<string,Offset>
  constructor(width:number,height:number,map?:object){
    this.width=width
    this.height=height
    if(map){
      this.history=placements.get(map)??new Map<string,Offset>()
      placements.set(map,this.history)
    }
  }
  private cell(x:number,y:number){return Math.floor(x/80)+':'+Math.floor(y/80)}
  private overlaps(x:number,y:number,r:number){
    for(let dx=-80;dx<=80;dx+=80)for(let dy=-80;dy<=80;dy+=80){
      const cell=this.cells.get(this.cell(x+dx,y+dy))
      if(cell?.some(s=>(s.x-x)**2+(s.y-y)**2<(s.radius+r+4)**2))return true
    }
    return false
  }
  reserve({x,y}:Position,pin:Pin,limit=60,id?:string):Offset{
    if(x< -90||y< -90||x>this.width+90||y>this.height+90)return [0,0]
    const parts=footprint(pin)
    const inside=x>=0&&y>=0&&x<=this.width&&y<=this.height
    const fits=([a,b]:Offset,extra=0)=>a*a+b*b<=(limit+1)**2&&parts.every(p=>{
      const u=x+a+p.x,v=y+b+p.y
      return (!a&&!b||u>=p.radius&&v>=p.radius&&u<=this.width-p.radius&&v<=this.height-p.radius)&&!this.overlaps(u,v,p.radius+extra)
    })
    let chosen=origin
    if(limit&&inside){
      const previous=id?this.history?.get(id):undefined
      if(previous&&fits(previous)){
        // Shorten on the same ray as neighbours recede. Require a little
        // extra room to move back, so fractional zoom cannot toggle a slot.
        chosen=inward.get(previous)?.find(o=>fits(o,4))??previous
      }else if(!fits(origin)){
        chosen=(previous?alternatives(previous):offsets).find(o=>fits(o))??origin
      }
      if(id&&this.history){
        this.history.delete(id)
        if(chosen!==origin){
          this.history.set(id,chosen)
          if(this.history.size>8192)this.history.delete(this.history.keys().next().value!)
        }
      }
    }
    const [dx,dy]=chosen
    for(const p of parts){
      const s={x:x+dx+p.x,y:y+dy+p.y,radius:p.radius}
      const key=this.cell(s.x,s.y),cell=this.cells.get(key)??[]
      cell.push(s);this.cells.set(key,cell)
    }
    return [dx,dy]
  }
}

export function placeFootprint(p:Record<string,unknown>,zoom:number):Pin{
  const size=markerDisplaySize(zoom,!!p.selected)
  if(p.nodeKind==='COUNT_GROUP')return {size:Math.max(40,markerDisplaySize(zoom)),count:compactCount(Number(p.count))}
  return {size,radius:size*(p.veryRough ? .76 : p.selected ? .66 : p.sketch ? .56 : .5),
    development:p.kind!=='CLIMBING_FACILITY'&&p.kind!=='SEARCH_AREA'&&(!!p.selected||zoom>=13),status:!!p.obsolete}
}

type Projector=Pick<import('maplibre-gl').Map,'project'|'getContainer'|'getZoom'>
export function placeLayout(map:Projector,data:GeoJSON.FeatureCollection){
  const {clientWidth,clientHeight}=map.getContainer(),zoom=map.getZoom()
  const layout=new PinLayout(clientWidth,clientHeight,map)
  const priority=(p:GeoJSON.GeoJsonProperties)=>p?.selected?3:p?.nodeKind==='PLACE'?2:1
  const order=[...data.features].sort((a,b)=>priority(b.properties)-priority(a.properties)||String(a.id).localeCompare(String(b.id)))
  // Only modify the renderer copy. Camera targets, editing, bounds, chooser
  // membership and underlying locations continue to use the original nodes.
  for(const f of order){
    const p=f.properties
    if(!p?.nodeKind||f.geometry.type!=='Point')continue
    const pos=map.project(f.geometry.coordinates as [number,number])
    const pin=placeFootprint(p,zoom)
    const key=p.nodeKey??f.id
    const [dx,dy]=layout.reserve(pos,pin,p.selected||p.sketch?0:p.nodeKind==='COUNT_GROUP'?78:48,
      key==null?undefined:'place:'+key)
    const scale=MARKER_IMAGE_CSS_PIXELS/pin.size
    p.groupOffset=[dx*scale,dy*scale]
    p.shifted=!!(dx||dy)
    p.offsetSize=p.shifted?pin.size:undefined
    p.markerPoint=f.geometry.coordinates
  }
  return data
}

// Rendered geometry is rounded to each tile's grid. Keep the original point
// for both the SVG and its tap target across tile zoom changes.
export function markerPoint(geometry:GeoJSON.Point,raw:unknown){
  let point=raw
  if(typeof point==='string')try{point=JSON.parse(point)}catch{point=null}
  return (Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)?point:geometry.coordinates) as [number,number]
}

// Decode sprite units at the size used to encode them. While the camera
// moves the face scales immediately, before the next layout reaches the tile.
// MapLibre returns array properties as JSON strings on rendered hits.
export function screenAnchor(pos:Position,raw:unknown,size:number){
  let offset=raw
  if(typeof raw==='string')try{offset=JSON.parse(raw)}catch{return pos}
  if(!Array.isArray(offset))return pos
  const scale=size/MARKER_IMAGE_CSS_PIXELS
  return {x:pos.x+offset[0]*scale,y:pos.y+offset[1]*scale}
}

export function reservePlace(layout:PinLayout,map:Pick<Projector,'project'|'getZoom'>,f:GeoJSON.Feature){
  if(f.geometry.type!=='Point')return
  const pin=placeFootprint(f.properties??{},map.getZoom())
  const pos=map.project(f.geometry.coordinates as [number,number])
  layout.reserve(screenAnchor(pos,f.properties?.groupOffset,f.properties?.offsetSize??pin.size),pin,0)
}

// The same geometry drives collision avoidance and taps on both discovery layers.
export function discoveryFootprint(p:Record<string,unknown>,zoom:number):Pin{
  const size=markerDisplaySize(zoom,!!p.selected)
  const lead=!!p.artwork&&p.artwork!=='LEAD'
  if(p.members)return {size:Math.max(40,size),count:String(p.label),lead}
  return {size,radius:size*(p.selected ? .6 : p.artwork ? OPPORTUNITY_SCALE/2 : .5),lead}
}

// Never let the transparent padding of a large count steal a neighbour's tap.
export function hitsPin(map:Pick<Projector,'project'|'getZoom'>,where:Position|[number,number],
  f:Pick<GeoJSON.Feature,'properties'|'geometry'>,padding=3){
  if(!f.geometry||f.geometry.type!=='Point')return true
  const p=f.properties??{},zoom=map.getZoom()
  const pin=p.nodeKind?placeFootprint(p,zoom):discoveryFootprint(p,zoom)
  const anchor=screenAnchor(map.project(markerPoint(f.geometry,p.markerPoint)),p.groupOffset??p.offset,p.offsetSize??pin.size)
  const [x,y]=Array.isArray(where)?where:[where.x,where.y]
  return footprint(pin).some(s=>(anchor.x+s.x-x)**2+(anchor.y+s.y-y)**2<=(s.radius+padding)**2)
}
