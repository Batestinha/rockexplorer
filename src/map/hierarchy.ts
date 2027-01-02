import type {FacilityDetails} from '../climbing/facility.js';
import type {VerificationEntry} from '../climbing/unverified.js';
import type {DisciplineMix} from './discipline-mix.js';
import {administrativeKeepOpen,collapseAdministrativeAreas,collapseOverlappingNodes,type MarkerFamily} from './marker-collapse.js';
import type {AdministrativeAssignment} from './administrative-areas.js';
import {CONTAINER_ZOOM_STEP,containerZoomSteps,containerOpeningBounds,type ContainerScreen} from './container-zoom.js';
import {geometryBounds} from './primitives.js';
/** Markers drawn beside the places (search areas, opportunities): their countries and regions, so every family opens
 * at the same zoom (administrativeOpening). */
export type MapNodeOptionsV1={selectedId?:string|null|undefined;otherAssignments?:Iterable<AdministrativeAssignment|undefined>|undefined};
import type {PlaceKind} from './presentation-types.js';
export type HierarchyPlace={placeId:string;parentPlaceId:string|null;name:string;kind:PlaceKind;location?:{coordinates:[number,number]}|null|undefined;labelPoint?:{coordinates:[number,number]}|null|undefined;
  footprint?:GeoJSON.Geometry|null|undefined;
  /** Bounds of all active linked parkings, computed once in the owner index. */
  parkingBounds?:[[number,number],[number,number]]|undefined;
  /** The owner's opening box: outline, sector parkings and every child container's box (container-zoom.ts). */
  openingBounds?:[[number,number],[number,number]]|undefined;
  /** The group has a border made from what it holds (group-borders.ts withGroupExtents). While it is open its tint
   * stands for it, as a stored outline did, so it needs no pin of its own among its members. */
  bordered?:boolean|undefined;
  /** The position is only a guide sketch's arrangement around an anchor: drawn so, but not surveyed. */
  certainty?:import('../climbing/very-rough.js').Certainty|undefined;
  sketch?:boolean|undefined;
  facility?:FacilityDetails|undefined;
  protectionStyle?:'SPORT'|'TRAD'|'MIXED'|'UNKNOWN'|undefined;
  /** Complete active subtree from the owner, including children without coordinates. */
  disciplineMix?:DisciplineMix|undefined;
  /** A sketch point more than VERY_ROUGH_METRES in doubt (isVeryRough): shown faded with a dashed ring, at its estimated coordinates. */
  veryRough?:boolean|undefined;
  /** Awaiting an update from its producer (the record's `obsolete`): shown faded with a clock badge, outline grey. */
  obsolete?:boolean|undefined;
  /** Its name is an unverified reading (details.unverifiedName): the label reads "<name> · Unverified". */
  unverifiedName?:boolean|undefined;
  nameVerification?:VerificationEntry|undefined;
  /** Its country and region (useAdministrativePlaces): at far zooms the map collapses into these. */
  administrative?:AdministrativeAssignment|undefined};
export type MapNodeV1={key:string;displayAnchorId?:string;point:[number,number];bounds:[[number,number],[number,number]];containerBounds?:[[number,number],[number,number]];immediateMemberCount:number;underlyingPlaceCount:number;children:{key:string;placeId:string;name:string;kind:PlaceKind;point:[number,number];underlyingPlaceCount:number;family?:MarkerFamily}[];nextExpansionZoom:number|null}&({kind:'PLACE';placeId:string}|{kind:'COUNT_GROUP';
  /** Set when the group is a country or region the far-zoom pass collapsed into. */
  area?:{id:string;level:0|1;name:string}|undefined});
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
export type MapNodeViewportBoundsV1 = {west:number;south:number;east:number;north:number;sectorOpeningZooms?:Readonly<Record<string,number>>;containerScreen?:ContainerScreen|undefined;
  /** The group somebody chose and the zoom its selection camera went to (MapView, through chooseMapGroup and
   * mapHierarchyViewport in selection-camera.ts). From that zoom inwards the group and
   * the groups above it are open, whatever their own opening step says at this moment: the step is measured on the
   * screen as it is now, and the screen changes right after a choice (a panel opens, a sheet is dragged), while the
   * camera has already stopped. Without this a chosen group could stay shut a step short of opening (user, 2027-01-01). */
  chosen?:{placeId:string;zoom:number}|undefined};
/** An explicit browse path overrides automatic zoom expansion. Containers on
 * the path reveal their immediate children; siblings remain named containers.
 * Undefined retains the legacy, zoom-driven browsing contract. */
export type MapHierarchyExpansion = {openContainerIds:readonly string[];selectedBoulder?:boolean};
// A direct link can be framed before the viewport has returned any ancestors.
// At the next whole zoom after sector scale, keep just that boulder's branch
// open even for tiny boxes. Ordinary browsing still uses the full fit rule.
export const BOULDER_REVEAL_ZOOM=Math.ceil(MAP_PLACE_EXPANSION_ZOOMS.SECTOR);

export function mapHierarchyExpansion(places:readonly HierarchyPlace[],selectedId:string|undefined):MapHierarchyExpansion|undefined {
  if(!selectedId)return undefined;
  const byId=new Map(places.map(place=>[place.placeId,place])),seen=new Set<string>(),path:string[]=[];
  let current=byId.get(selectedId);
  if(!current)return undefined;
  const selectedBoulder=current.kind==="BOULDER"&&Boolean(markerPoint(current));
  while(current&&!seen.has(current.placeId)){
    seen.add(current.placeId);
    if(current.kind!=="BOULDER"&&current.kind!=="CLIMBING_FACILITY")path.unshift(current.placeId);
    current=current.parentPlaceId?byId.get(current.parentPlaceId):undefined;
  }
  return selectedBoulder?{openContainerIds:path,selectedBoulder}:{openContainerIds:path};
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
  const point=place.kind==='BOULDER'||place.kind==='CLIMBING_FACILITY'?place.location??place.labelPoint:
    place.labelPoint??(physicalContainer(place)||place.kind==='CLIFF'?place.location:null);
  return point ? point.coordinates as Point : null;
}

/** The same open/closed decision for markers, boundaries and sector access.
 * An empty sector can still open its access even without loaded boulders. */
export function isMapContainerOpen(place:HierarchyPlace,zoom:number,opened?:ReadonlySet<string>,viewport?:MapNodeViewportBoundsV1,selectedBoulder=false):boolean {
  if(place.kind==='BOULDER'||place.kind==='CLIMBING_FACILITY')return false;
  if(place.kind==='PLACE')return true;
  const level=Number(Math.max(0,Math.min(MAX_ZOOM,zoom)).toFixed(5));
  const bounds=containerOpeningBounds(place),steps=bounds&&viewport?.containerScreen&&containerZoomSteps(bounds,viewport.containerScreen);
  if(selectedBoulder&&opened?.has(place.placeId)&&level>=BOULDER_REVEAL_ZOOM)return true;
  if(steps){
    if(opened&&!opened.has(place.placeId))return false;
    const chosen=opened&&viewport?.chosen&&opened.has(viewport.chosen.placeId)?Number(viewport.chosen.zoom.toFixed(5)):Infinity;
    return level>=Math.min(steps.open,chosen);
  }
  return opened?opened.has(place.placeId):level>MAP_PLACE_EXPANSION_ZOOMS[place.kind];
}
const physicalContainer=(p:HierarchyPlace):p is HierarchyPlace&{kind:'REGION'|'AREA'|'SECTOR'}=>p.kind==='REGION'||p.kind==='AREA'||p.kind==='SECTOR';

/** A display reference, never a measurement, route target, or inferred border.
 * Prefer an immediate child, then the nearest located generation. Break ties
 * by identity so panning, input order and translated names cannot move it. */
export function descendantAnchors(places:readonly HierarchyPlace[]){
  const byId=new Map(places.map(p=>[p.placeId,p]));
  const anchors=new Map<string,{id:string;point:Point;depth:number}>();
  for(const p of places){
    if(!physicalContainer(p)&&p.kind!=='CLIFF'&&p.kind!=='BOULDER')continue;
    const point=markerPoint(p)??p.location?.coordinates;
    if(!point||!point.every(Number.isFinite))continue;
    let parent=p.parentPlaceId;
    for(let depth=1;parent&&depth<=3;depth++){
      const container=byId.get(parent);
      if(!container||!physicalContainer(container)||markerPoint(container)||container.location)break;
      const prior=anchors.get(parent);
      if(!prior||prior.depth>depth||prior.depth===depth&&p.placeId<prior.id)
        anchors.set(parent,{id:p.placeId,point,depth});
      parent=container.parentPlaceId;
    }
  }
  return anchors;
}

/** Roll the opening thresholds up as well as the owner's bounds. Identical
 * boxes must still expose the intermediate levels in ordinary zoom browsing.
 * Explicit selections keep their own camera and access framing. */
export const CLIMBING_DETAIL_ZOOM=8;
export function branchOpenings(places:readonly HierarchyPlace[],viewport?:MapNodeViewportBoundsV1){
  const levels=new Map<string,number>(),screen=viewport?.containerScreen;
  if(!screen)return levels;
  for(const p of places)if(physicalContainer(p)){
    const bounds=containerOpeningBounds(p),steps=bounds&&containerZoomSteps(bounds,screen);
    // A few metres between pins (or a remote parking) is not the scale
    // of a region. Use its normal browsing tier as the latest transition
    // without an outline. Wider frames and explicit selection still fit.
    if(steps)levels.set(p.placeId,p.footprint?steps.open:Math.min(steps.open,Math.ceil(MAP_PLACE_EXPANSION_ZOOMS[p.kind])));
  }
  if(!levels.size)return levels;
  const byId=new Map(places.map(p=>[p.placeId,p]));
  const at=(p:HierarchyPlace)=>levels.get(p.placeId)??(p.kind==='BOULDER'?Infinity:MAP_PLACE_EXPANSION_ZOOMS[p.kind]);
  // The geographic overview owns the map below zoom 8. Reserve the first
  // detail step for the region even when its entire territory cannot fit.
  for(const p of places){
    if(p.kind!=='AREA'||!p.parentPlaceId||byId.get(p.parentPlaceId)?.kind!=='REGION')continue;
    for(const [id,n] of [[p.parentPlaceId,1],[p.placeId,2]] as const)if(levels.has(id))
      levels.set(id,Math.max(levels.get(id)!,CLIMBING_DETAIL_ZOOM+n*CONTAINER_ZOOM_STEP));
  }
  for(const p of places)if(p.kind==='SECTOR'&&p.parentPlaceId&&byId.get(p.parentPlaceId)?.kind==='AREA'&&levels.has(p.placeId))
    levels.set(p.placeId,Math.max(levels.get(p.placeId)!,CLIMBING_DETAIL_ZOOM+3*CONTAINER_ZOOM_STEP));
  for(const kind of ['SECTOR','AREA'])for(const p of places){
    if(p.kind!==kind||!p.parentPlaceId)continue;
    const parent=byId.get(p.parentPlaceId);
    if(!parent||parent.kind!==(kind==='SECTOR'?'AREA':'REGION'))continue;
    const latest=Math.max(0,at(p)-CONTAINER_ZOOM_STEP);
    if(at(parent)>latest)levels.set(parent.placeId,latest);
  }
  return levels;
}

function branchOpen(place:HierarchyPlace,zoom:number,levels:ReadonlyMap<string,number>,opened?:ReadonlySet<string>,viewport?:MapNodeViewportBoundsV1,selectedBoulder=false){
  const threshold=levels.get(place.placeId);
  return threshold===undefined?isMapContainerOpen(place,zoom,opened,viewport,selectedBoulder):Number(zoom.toFixed(5))>=threshold;
}

export function openMapContainerIds(places:readonly HierarchyPlace[],zoom:number,expansion?:MapHierarchyExpansion,viewport?:MapNodeViewportBoundsV1):Set<string>{
  const levels=expansion?new Map<string,number>():branchOpenings(places,viewport);
  const byId=new Map(places.map(p=>[p.placeId,p])),children=new Map<string,HierarchyPlace[]>();
  for(const place of places)if(place.parentPlaceId&&byId.has(place.parentPlaceId)){
    const list=children.get(place.parentPlaceId)??[];list.push(place);children.set(place.parentPlaceId,list);
  }
  const opened=expansion?new Set(expansion.openContainerIds):undefined,result=new Set<string>(),visited=new Set<string>();
  const visit=(place:HierarchyPlace)=>{
    if(visited.has(place.placeId))return;visited.add(place.placeId);
    if(!branchOpen(place,zoom,levels,opened,viewport,expansion?.selectedBoulder))return;
    result.add(place.placeId);for(const child of children.get(place.placeId)??[])visit(child);
  };
  for(const place of places)if(!place.parentPlaceId||!byId.has(place.parentPlaceId))visit(place);
  return result;
}

/** Shared named hierarchy for connected, saved, 2D and 3D maps. Apply filters first.
 * Resolve the hierarchy before grouping compatible neighbours.
 */
export function buildMapNodesV1(places: readonly HierarchyPlace[], zoom: number,
  viewport?: MapNodeViewportBoundsV1, expansion?:MapHierarchyExpansion, options:MapNodeOptionsV1={}): MapNodeV1[] {
  const anchors=descendantAnchors(places),levels=expansion?new Map<string,number>():branchOpenings(places,viewport);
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
    const point = markerPoint(place)??anchors.get(place.placeId)?.point??null;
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
    const box=geometryBounds(place.footprint),opening=containerOpeningBounds(place),steps=opening&&viewport?.containerScreen&&containerZoomSteps(opening,viewport.containerScreen);
    const threshold=place.kind==='BOULDER'?Infinity:MAP_PLACE_EXPANSION_ZOOMS[place.kind];
    if (place.kind==='PLACE'||descendants.length && branchOpen(place,zoom,levels,opened,viewport,expansion?.selectedBoulder)) {
      // A boundary or a border tint keeps an opened selection visible. A point-only selection
      // needs its own pin alongside the children, never a borrowed anchor.
      if (place.placeId===options.selectedId && physicalContainer(place) && !box && !place.bordered) {
        const point=markerPoint(place);
        if(point && inside(point)) nodes.push({kind:'PLACE',key:'place:'+place.placeId,placeId:place.placeId,
          point,bounds:[point,point],...(opening?{containerBounds:opening}:{}),
          immediateMemberCount:1,underlyingPlaceCount:1,children:[],nextExpansionZoom:null});
      }
      for (const child of descendants) visit(child);
      return;
    }
    const measured=measure(place); if (!measured.visible || !measured.anchor || !measured.bounds) return;
    nodes.push({kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,
      point:measured.anchor,...(anchors.has(place.placeId)?{displayAnchorId:anchors.get(place.placeId)!.id}:{}),...(opening?{containerBounds:opening}:{}),bounds:box?[[box[0],box[1]],[box[2],box[3]]]:measured.bounds,immediateMemberCount:Math.max(1,descendants.length),
      underlyingPlaceCount:measured.count,
      children:descendants.flatMap(child=>{
        const point=measure(child).anchor; return point?[{key:`place:${child.placeId}`,placeId:child.placeId,
          name:child.name,kind:child.kind,point,underlyingPlaceCount:measure(child).count}]:[];
      }),nextExpansionZoom:descendants.length?(levels.get(place.placeId)??steps?.open??Math.floor(threshold)+1):null});
  };
  for (const place of places) if (place.kind==='CLIMBING_FACILITY'||!place.parentPlaceId || !byId.has(place.parentPlaceId)) visit(place);
  // Areas holding a place on an explicit browse path stay open, so a selection is never hidden inside its country.
  const keepOpen=administrativeKeepOpen(byId,expansion?.openContainerIds);
  const path=options.selectedId?mapNodeSelectionAncestors([options.selectedId],places):new Set<string>();
  const pinned=nodes.filter(n=>n.kind==='PLACE'&&path.has(n.placeId));
  const others=pinned.length?nodes.filter(n=>!pinned.includes(n)):nodes;
  const regional=collapseAdministrativeAreas(others,byId,zoom,keepOpen,options.otherAssignments,viewport?.containerScreen);
  return [...pinned,...collapseOverlappingNodes(regional,byId,zoom)].sort((a,b)=>a.key.localeCompare(b.key));
}

/** Any group the collision pass made, whatever its families. */
export function isCountGroup(node:MapNodeV1):boolean {
  return node.kind==='COUNT_GROUP'&&(node.children.length>1||Boolean(node.area));
}
export function isGymGroup(node:MapNodeV1):boolean {
  return isCountGroup(node)&&node.children.length>0&&node.children.every(child=>child.kind==='CLIMBING_FACILITY');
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
