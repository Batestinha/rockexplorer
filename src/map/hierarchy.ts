import type {PlaceKind} from './presentation-types.js';
export type HierarchyPlace={placeId:string;parentPlaceId:string|null;name:string;kind:PlaceKind;location?:{coordinates:[number,number]}|null|undefined;labelPoint?:{coordinates:[number,number]}|null|undefined};
export type MapNodeV1={key:string;point:[number,number];bounds:[[number,number],[number,number]];immediateMemberCount:number;underlyingPlaceCount:number;children:{key:string;placeId:string;name:string;kind:PlaceKind;point:[number,number];underlyingPlaceCount:number}[];nextExpansionZoom:number|null}&({kind:'PLACE';placeId:string}|{kind:'COUNT_GROUP'});
// Keep each named container visible through the user-selected fractional zoom.
export const MAP_PLACE_EXPANSION_ZOOMS = {
  REGION: 12.60469, AREA: 14.84809, SECTOR: 16.85221, SEARCH_AREA: 12.60469, PLACE: 16.85221,
} as const;
/** Boulders are too many to name on the map until it is this close. */
export const MAP_BOULDER_LABEL_MINIMUM_ZOOM = 18;
export const MAP_NODE_COLLISION_PIXELS = 44;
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
    if(current.kind!=="BOULDER")path.unshift(current.placeId);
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
  const point = place.kind === "BOULDER" ? place.location : place.labelPoint;
  return point ? point.coordinates as Point : null;
}

/** The same open/closed decision for markers, boundaries and sector access.
 * An empty sector can still open its access even without loaded boulders. */
export function isMapContainerOpen(place:HierarchyPlace,zoom:number,opened?:ReadonlySet<string>,viewport?:MapNodeViewportBoundsV1):boolean {
  if(place.kind==='BOULDER')return false;
  const level=Number(Math.max(0,Math.min(MAX_ZOOM,zoom)).toFixed(5));
  const fitted=place.kind==='SECTOR'?viewport?.sectorOpeningZooms?.[place.placeId]:undefined;
  return opened?opened.has(place.placeId):(fitted!==undefined?level>=Number(fitted.toFixed(5)):level>MAP_PLACE_EXPANSION_ZOOMS[place.kind])||!markerPoint(place);
}
function automaticExpansion(places:readonly HierarchyPlace[],zoom:number,viewport?:MapNodeViewportBoundsV1){
  if(!viewport?.sectorOpeningZooms)return undefined;
  const byId=new Map(places.map(p=>[p.placeId,p])),opened=new Set(places.filter(p=>isMapContainerOpen(p,zoom,undefined,viewport)).map(p=>p.placeId));
  for(const place of places)if(place.kind==='SECTOR'&&opened.has(place.placeId)){
    const seen=new Set<string>();let id=place.parentPlaceId;
    while(id&&!seen.has(id)){seen.add(id);opened.add(id);id=byId.get(id)?.parentPlaceId??null;}
  }
  return opened;
}
export function openMapContainerIds(places:readonly HierarchyPlace[],zoom:number,expansion?:MapHierarchyExpansion,viewport?:MapNodeViewportBoundsV1):Set<string>{
  const byId=new Map(places.map(p=>[p.placeId,p])),children=new Map<string,HierarchyPlace[]>();
  for(const place of places)if(place.parentPlaceId&&byId.has(place.parentPlaceId)){
    const list=children.get(place.parentPlaceId)??[];list.push(place);children.set(place.parentPlaceId,list);
  }
  const opened=expansion?new Set(expansion.openContainerIds):automaticExpansion(places,zoom,viewport),result=new Set<string>(),visited=new Set<string>();
  const visit=(place:HierarchyPlace)=>{
    if(visited.has(place.placeId))return;visited.add(place.placeId);
    if(!isMapContainerOpen(place,zoom,opened,viewport))return;
    result.add(place.placeId);for(const child of children.get(place.placeId)??[])visit(child);
  };
  for(const place of places)if(!place.parentPlaceId||!byId.has(place.parentPlaceId))visit(place);
  return result;
}

/** Shared named hierarchy for connected, saved, 2D and 3D maps. Apply filters first.
 * COUNT_GROUP remains readable for compatibility; place feeds never emit one.
 */
export function buildMapNodesV1(places: readonly HierarchyPlace[], zoom: number,
  viewport?: MapNodeViewportBoundsV1, expansion?:MapHierarchyExpansion): MapNodeV1[] {
  const byId = new Map(places.map(place => [place.placeId, place]));
  const children = new Map<string, HierarchyPlace[]>();
  for (const place of places) if (place.parentPlaceId && byId.has(place.parentPlaceId)) {
    const values = children.get(place.parentPlaceId) ?? [];
    values.push(place); children.set(place.parentPlaceId, values);
  }
  for (const values of children.values()) values.sort((a,b)=>a.placeId.localeCompare(b.placeId));
  const inside = (point:Point) => !viewport ||
    (viewport.west>viewport.east?point[0]>=viewport.west||point[0]<=viewport.east:point[0]>=viewport.west&&point[0]<=viewport.east)&&
    point[1]>=viewport.south && point[1]<=viewport.north;
  const measurements = new Map<string,{count:number;anchor:Point|null;bounds:[Point,Point]|null}>();
  const measuring = new Set<string>();
  const measure = (place:HierarchyPlace): {count:number;anchor:Point|null;bounds:[Point,Point]|null} => {
    const known = measurements.get(place.placeId); if (known) return known;
    if (measuring.has(place.placeId)) return {count:0,anchor:null,bounds:null};
    measuring.add(place.placeId);
    const point = markerPoint(place);
    const own = point && inside(point) ? point : null;
    let count=1, anchor=own, anchorDistance=Infinity;
    let bounds:[Point,Point]|null=point?[[...point],[...point]]:null;
    for (const child of children.get(place.placeId) ?? []) {
      const next=measure(child); count+=next.count;
      // A container outside the viewport remains named, anchored at the visible
      // descendant nearest its own label point (stable while panning), instead of
      // skipping directly to that descendant's level.
      if (!own && next.anchor) {
        const distance = point ? (next.anchor[0]-point[0])**2+(next.anchor[1]-point[1])**2 : 0;
        if (distance < anchorDistance) { anchor=next.anchor; anchorDistance=distance; }
      }
      if (next.bounds) bounds=bounds?[
        [Math.min(bounds[0][0],next.bounds[0][0]),Math.min(bounds[0][1],next.bounds[0][1])],
        [Math.max(bounds[1][0],next.bounds[1][0]),Math.max(bounds[1][1],next.bounds[1][1])],
      ]:next.bounds;
    }
    measuring.delete(place.placeId);
    const result={count,anchor,bounds}; measurements.set(place.placeId,result); return result;
  };
  // The shared camera URL stores five decimals. Match that precision so a
  // renderer round trip cannot cross a boundary through floating point noise.
  const opened=expansion?new Set(expansion.openContainerIds):automaticExpansion(places,zoom,viewport);
  const nodes:MapNodeV1[]=[];
  const visited=new Set<string>();
  const visit=(place:HierarchyPlace) => {
    if (visited.has(place.placeId)) return; visited.add(place.placeId);
    const descendants=children.get(place.placeId) ?? [];
    const threshold=place.kind==='BOULDER'?Infinity:MAP_PLACE_EXPANSION_ZOOMS[place.kind];
    if (descendants.length && isMapContainerOpen(place,zoom,opened,viewport)) {
      for (const child of descendants) visit(child);
      return;
    }
    const measured=measure(place); if (!measured.anchor || !measured.bounds) return;
    nodes.push({kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,
      point:measured.anchor,bounds:measured.bounds,immediateMemberCount:Math.max(1,descendants.length),
      underlyingPlaceCount:measured.count,
      children:descendants.flatMap(child=>{
        const point=markerPoint(child); return point?[{key:`place:${child.placeId}`,placeId:child.placeId,
          name:child.name,kind:child.kind,point,underlyingPlaceCount:measure(child).count}]:[];
      }),nextExpansionZoom:descendants.length?Math.floor(threshold)+1:null});
  };
  for (const place of places) if (!place.parentPlaceId || !byId.has(place.parentPlaceId)) visit(place);
  return nodes.sort((a,b)=>a.key.localeCompare(b.key));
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
