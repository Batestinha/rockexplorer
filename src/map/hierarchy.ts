import type {FacilityDetails} from '../climbing/facility.js';
import type {PlaceKind} from './presentation-types.js';
export type HierarchyPlace={placeId:string;parentPlaceId:string|null;name:string;kind:PlaceKind;location?:{coordinates:[number,number]}|null|undefined;labelPoint?:{coordinates:[number,number]}|null|undefined;
  /** The position is only a guide sketch's arrangement around an anchor: drawn so, but not surveyed. */
  sketch?:boolean|undefined;
  facility?:FacilityDetails|undefined;
  protectionStyle?:'SPORT'|'TRAD'|'MIXED'|'UNKNOWN'|undefined;
  /** A sketch point more than VERY_ROUGH_METRES in doubt (isVeryRough): shown faded with a dashed ring, inside its sector. */
  veryRough?:boolean|undefined};
export type MapNodeV1={key:string;point:[number,number];bounds:[[number,number],[number,number]];immediateMemberCount:number;underlyingPlaceCount:number;children:{key:string;placeId:string;name:string;kind:PlaceKind;point:[number,number];underlyingPlaceCount:number}[];nextExpansionZoom:number|null}&({kind:'PLACE';placeId:string}|{kind:'COUNT_GROUP'});
// Keep each named container visible through the user-selected fractional zoom.
export const MAP_PLACE_EXPANSION_ZOOMS = {
  REGION: 12.60469, AREA: 14.84809, SECTOR: 16.85221, CLIMBING_FACILITY: 22, CLIFF: 18, SEARCH_AREA: 12.60469, PLACE: 16.85221,
} as const;
/** Boulders are too many to name on the map until it is this close. */
export const MAP_BOULDER_LABEL_MINIMUM_ZOOM = 18;
export const MAP_NODE_COLLISION_PIXELS = 44;
/** Full gym pin footprint, including its badge, in CSS pixels. */
export const GYM_NODE_COLLISION_PIXELS = 64;
const MAX_ZOOM = 22;
type Point = [number, number];
export type MapNodeViewportBoundsV1 = {west:number;south:number;east:number;north:number;sectorOpeningZooms?:Readonly<Record<string,number>>};
/** An explicit browse path overrides automatic zoom expansion. Containers on
 * the path reveal their immediate children; siblings remain named containers.
 * Undefined retains the legacy, zoom-driven browsing contract. */
export type MapHierarchyExpansion = {openContainerIds:readonly string[]};

export function mapHierarchyExpansion(places:readonly HierarchyPlace[],selectedId:string|undefined):MapHierarchyExpansion|undefined {
  if(!selectedId)return undefined;
  const byId=new Map(places.map(place=>[place.placeId,place])),seen=new Set<string>(),path:string[]=[];
  let current=byId.get(selectedId);
  if(!current)return undefined;
  while(current&&!seen.has(current.placeId)){
    seen.add(current.placeId);
    if(current.kind!=="BOULDER"&&current.kind!=="CLIMBING_FACILITY")path.unshift(current.placeId);
    current=current.parentPlaceId?byId.get(current.parentPlaceId):undefined;
  }
  return {openContainerIds:path};
}

function mercator(point: Point, zoom: number): Point {
  const latitude = Math.max(-85.051129, Math.min(85.051129, point[1]));
  const scale = 512 * 2 ** zoom;
  const radians = latitude * Math.PI / 180;
  return [(point[0] + 180) / 360 * scale,
    (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * scale];
}

function markerPoint(place: HierarchyPlace): Point | null {
  if(place.kind==='PLACE')return null;
  const point = place.kind === "BOULDER" || place.kind === 'CLIMBING_FACILITY' ? place.location??place.labelPoint : place.labelPoint;
  return point ? point.coordinates as Point : null;
}

/** The same open/closed decision for markers, boundaries and sector access.
 * An empty sector can still open its access even without loaded boulders. */
export function isMapContainerOpen(place:HierarchyPlace,zoom:number,opened?:ReadonlySet<string>,viewport?:MapNodeViewportBoundsV1):boolean {
  if(place.kind==='BOULDER'||place.kind==='CLIMBING_FACILITY')return false;
  if(place.kind==='PLACE')return true;
  const level=Number(Math.max(0,Math.min(MAX_ZOOM,zoom)).toFixed(5));
  return opened?opened.has(place.placeId):level>MAP_PLACE_EXPANSION_ZOOMS[place.kind]||place.kind!=='SECTOR'&&!markerPoint(place);
}
export function openMapContainerIds(places:readonly HierarchyPlace[],zoom:number,expansion?:MapHierarchyExpansion,viewport?:MapNodeViewportBoundsV1):Set<string>{
  const byId=new Map(places.map(p=>[p.placeId,p])),children=new Map<string,HierarchyPlace[]>();
  for(const place of places)if(place.parentPlaceId&&byId.has(place.parentPlaceId)){
    const list=children.get(place.parentPlaceId)??[];list.push(place);children.set(place.parentPlaceId,list);
  }
  const opened=expansion?new Set(expansion.openContainerIds):undefined,result=new Set<string>(),visited=new Set<string>();
  const visit=(place:HierarchyPlace)=>{
    if(visited.has(place.placeId))return;visited.add(place.placeId);
    if(!isMapContainerOpen(place,zoom,opened,viewport))return;
    result.add(place.placeId);for(const child of children.get(place.placeId)??[])visit(child);
  };
  for(const place of places)if(!place.parentPlaceId||!byId.has(place.parentPlaceId))visit(place);
  return result;
}

/** Shared named hierarchy for connected, saved, 2D and 3D maps. Apply filters first.
 * Natural places retain their named hierarchy. Only overlapping gyms collapse.
 */
export function buildMapNodesV1(places: readonly HierarchyPlace[], zoom: number,
  viewport?: MapNodeViewportBoundsV1, expansion?:MapHierarchyExpansion): MapNodeV1[] {
  const byId = new Map(places.map(place => [place.placeId, place]));
  const children = new Map<string, HierarchyPlace[]>();
  for (const place of places) if (place.kind!=='CLIMBING_FACILITY'&&place.parentPlaceId && byId.has(place.parentPlaceId)) {
    const values = children.get(place.parentPlaceId) ?? [];
    values.push(place); children.set(place.parentPlaceId, values);
  }
  for (const values of children.values()) values.sort((a,b)=>a.placeId.localeCompare(b.placeId));
  const inside = (point:Point) => !viewport ||
    (viewport.west>viewport.east?point[0]>=viewport.west||point[0]<=viewport.east:point[0]>=viewport.west&&point[0]<=viewport.east)&&
    point[1]>=viewport.south && point[1]<=viewport.north;
  const measurements = new Map<string,{count:number;anchor:Point|null;bounds:[Point,Point]|null;visible:boolean}>();
  const measuring = new Set<string>();
  const measure = (place:HierarchyPlace): {count:number;anchor:Point|null;bounds:[Point,Point]|null;visible:boolean} => {
    const known = measurements.get(place.placeId); if (known) return known;
    if (measuring.has(place.placeId)) return {count:0,anchor:null,bounds:null,visible:false};
    measuring.add(place.placeId);
    const point = markerPoint(place);
    let count=place.kind==='PLACE'?0:1,visible=Boolean(point&&inside(point));
    let bounds:[Point,Point]|null=point?[[...point],[...point]]:null;
    for (const child of children.get(place.placeId) ?? []) {
      const next=measure(child); count+=next.count;
      visible ||= next.visible;
      if (next.bounds) bounds=bounds?[
        [Math.min(bounds[0][0],next.bounds[0][0]),Math.min(bounds[0][1],next.bounds[0][1])],
        [Math.max(bounds[1][0],next.bounds[1][0]),Math.max(bounds[1][1],next.bounds[1][1])],
      ]:next.bounds;
    }
    measuring.delete(place.placeId);
    // Visibility can change with the camera; the geographic pin cannot. An
    // off-screen label stays off-screen instead of impersonating a descendant.
    const result={count,anchor:point,bounds,visible}; measurements.set(place.placeId,result); return result;
  };
  // The shared camera URL stores five decimals. Match that precision so a
  // renderer round trip cannot cross a boundary through floating point noise.
  const opened=expansion?new Set(expansion.openContainerIds):undefined;
  const nodes:MapNodeV1[]=[];
  const visited=new Set<string>();
  const visit=(place:HierarchyPlace) => {
    if (visited.has(place.placeId)) return; visited.add(place.placeId);
    const descendants=children.get(place.placeId) ?? [];
    const threshold=place.kind==='BOULDER'?Infinity:MAP_PLACE_EXPANSION_ZOOMS[place.kind];
    if (place.kind==='PLACE'||descendants.length && isMapContainerOpen(place,zoom,opened,viewport)) {
      for (const child of descendants) visit(child);
      return;
    }
    const measured=measure(place); if (!measured.visible || !measured.anchor || !measured.bounds) return;
    nodes.push({kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,
      point:measured.anchor,bounds:measured.bounds,immediateMemberCount:Math.max(1,descendants.length),
      underlyingPlaceCount:measured.count,
      children:descendants.flatMap(child=>{
        const point=markerPoint(child); return point?[{key:`place:${child.placeId}`,placeId:child.placeId,
          name:child.name,kind:child.kind,point,underlyingPlaceCount:measure(child).count}]:[];
      }),nextExpansionZoom:descendants.length?Math.floor(threshold)+1:null});
  };
  for (const place of places) if (place.kind==='CLIMBING_FACILITY'||!place.parentPlaceId || !byId.has(place.parentPlaceId)) visit(place);
  return collapseGymNodes(nodes,byId,zoom).sort((a,b)=>a.key.localeCompare(b.key));
}

export function isGymGroup(node:MapNodeV1):boolean {
  return node.kind==='COUNT_GROUP'&&node.children.length>1&&node.children.every(child=>child.kind==='CLIMBING_FACILITY');
}

/** Connected overlaps are independent of feed order and never absorb natural places. */
function gymPartitions(nodes:readonly MapNodeV1[],zoom:number):MapNodeV1[][] {
  const points=nodes.map(node=>mercator(node.point,zoom)),parents=nodes.map((_,i)=>i),cells=new Map<string,number[]>();
  const root=(i:number):number=>{while(parents[i]!==i){parents[i]=parents[parents[i]!]!;i=parents[i]!;}return i;};
  const size=GYM_NODE_COLLISION_PIXELS,world=512*2**zoom;
  for(let i=0;i<nodes.length;i++){
    const [x,y]=points[i]!,row=Math.floor(y/size);
    // Wrapped copies allow gyms on either side of the date line to meet.
    for(const wrapped of [x-world,x,x+world]){
      const column=Math.floor(wrapped/size);
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const j of cells.get(`${column+dx}:${row+dy}`)??[]){
        const other=points[j]!,distance=Math.abs(x-other[0]);
        if(Math.min(distance,world-distance)<size&&Math.abs(y-other[1])<size)parents[root(i)]=root(j);
      }
    }
    const key=`${Math.floor(x/size)}:${row}`,cell=cells.get(key)??[];cell.push(i);cells.set(key,cell);
  }
  const groups=new Map<number,MapNodeV1[]>();
  nodes.forEach((node,i)=>{const key=root(i),group=groups.get(key)??[];group.push(node);groups.set(key,group);});
  return [...groups.values()];
}
function collapseGymNodes(nodes:MapNodeV1[],places:ReadonlyMap<string,HierarchyPlace>,zoom:number):MapNodeV1[]{
  const gyms=nodes.filter(node=>node.kind==='PLACE'&&places.get(node.placeId)?.kind==='CLIMBING_FACILITY');
  if(gyms.length<2)return nodes;
  const gymKeys=new Set(gyms.map(node=>node.key)),level=Math.max(0,Math.min(MAX_ZOOM,zoom));
  const grouped=gymPartitions(gyms,level).map((members):MapNodeV1=>{
    if(members.length===1)return members[0]!;
    members.sort((a,b)=>a.key.localeCompare(b.key));
    const children=members.flatMap(node=>{
      if(node.kind!=='PLACE')return [];
      const place=places.get(node.placeId)!;
      return [{key:node.key,placeId:node.placeId,name:place.name,kind:place.kind,point:node.point,underlyingPlaceCount:1}];
    });
    const origin=members[0]!.point[0],unwrapped=members.map(node=>[origin+((node.point[0]-origin+540)%360)-180,node.point[1]] as Point);
    const west=Math.min(...unwrapped.map(p=>p[0])),east=Math.max(...unwrapped.map(p=>p[0]));
    const south=Math.min(...unwrapped.map(p=>p[1])),north=Math.max(...unwrapped.map(p=>p[1]));
    const longitude=unwrapped.reduce((sum,p)=>sum+p[0],0)/members.length;
    let nextExpansionZoom:number|null=null;
    if(west!==east||south!==north)for(let next=Math.floor(level)+1;next<=MAX_ZOOM;next++){
      if(gymPartitions(members,next).length>1){nextExpansionZoom=next;break;}
    }
    return {kind:'COUNT_GROUP',key:`gym-group:${children.map(child=>child.placeId).join(':')}`,
      point:[((longitude+540)%360)-180,unwrapped.reduce((sum,p)=>sum+p[1],0)/members.length],bounds:[[west,south],[east,north]],
      immediateMemberCount:children.length,underlyingPlaceCount:children.length,children,nextExpansionZoom};
  });
  return [...nodes.filter(node=>!gymKeys.has(node.key)),...grouped];
}

/** A tap-only chooser for overlapping named markers. Never put this node in a map feed. */
export function mapPlaceOverlapV1(nodes:readonly MapNodeV1[], selectedKey:string, zoom:number,
  places:readonly HierarchyPlace[]): MapNodeV1|null {
  const selected=nodes.find(node=>node.key===selectedKey); if (!selected || selected.kind!=='PLACE') return null;
  const point=mercator(selected.point,zoom);
  const members=nodes.filter(node=>node.kind==='PLACE' && (()=>{
    const candidate=mercator(node.point,zoom);
    return Math.hypot(point[0]-candidate[0],point[1]-candidate[1])<MAP_NODE_COLLISION_PIXELS;
  })());
  if (members.length<2) return null;
  const byId=new Map(places.map(place=>[place.placeId,place]));
  const summaries=members.flatMap(node=>{
    if (node.kind!=='PLACE') return [];
    const place=byId.get(node.placeId); return place?[{key:node.key,placeId:node.placeId,
      name:place.name,kind:place.kind,point:node.point,underlyingPlaceCount:node.underlyingPlaceCount}]:[];
  }).sort((a,b)=>a.key.localeCompare(b.key));
  if (summaries.length<2) return null;
  return {kind:'COUNT_GROUP',key:`overlap:${summaries.map(child=>child.placeId).join(':')}`,
    point:selected.point,bounds:selected.bounds,immediateMemberCount:summaries.length,
    underlyingPlaceCount:summaries.reduce((sum,child)=>sum+child.underlyingPlaceCount,0),
    children:summaries,nextExpansionZoom:null};
}

export function mapNodeSelectionAncestors(selectedPlaceIds:readonly string[],
  places:readonly HierarchyPlace[]):Set<string>{
  const selected=new Set<string>();
  const byId=new Map(places.map(place=>[place.placeId,place]));
  for(const selectedId of selectedPlaceIds){
    let current:string|null=selectedId;
    const seen=new Set<string>();
    while(current&&!seen.has(current)){
      seen.add(current);selected.add(current);current=byId.get(current)?.parentPlaceId??null;
    }
  }
  return selected;
}
