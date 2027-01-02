import type {Map as LibreMap} from 'maplibre-gl';
import {BOULDER_REVEAL_ZOOM,MAP_PLACE_EXPANSION_ZOOMS,type MapNodeV1,type MapNodeViewportBoundsV1,type HierarchyPlace} from './hierarchy.js';
import type {FootprintPlace} from './container-footprints.js';
import {containerBoundsCenter,containerZoomSteps,containerOpeningBounds,type ContainerScreen} from './container-zoom.js';
import {sheetHeight,type SheetDetent} from '../mobile-sheet.js';
const COMPACT_MAP_QUERY='(max-width:800px), (max-width:1000px) and (max-height:500px)';
type FitPadding={left:number;right:number;top:number;bottom:number};
function fitPadding(width:number,height:number,mobile:boolean,bottom:number,chromeTop=0):FitPadding{
  return mobile?{left:24,right:24,top:Math.max(40,chromeTop+12),bottom:Math.min(bottom+24,height*.45)}:
    {left:72,right:Math.min(440,width*.4),top:88,bottom:72};
}
/** Pixels of the map's right edge covered by the workspace's open side panel. Phones use a bottom sheet instead (0).
 * Every renderer passes its map element, so 2D, Google and 3D clear the same panel. */
export function mapPanelRightInset(element:Element|null|undefined):number{
  if(!element||typeof window==='undefined'||window.matchMedia(COMPACT_MAP_QUERY).matches)return 0;
  const panel=element.closest?.('.rockexplorer-workspace')?.querySelector<HTMLElement>('[data-explorer-panel-host]:not([hidden])');
  if(!panel)return 0;
  const map=element.getBoundingClientRect(),side=panel.getBoundingClientRect();
  if(!(side.width>0&&side.height>0)||side.left>=map.right||side.right<=map.left||side.bottom<=map.top||side.top>=map.bottom)return 0;
  return Math.max(0,Math.min(map.width,map.right-side.left));
}
/** The one rule for the phone bottom sheet's share of the map: the height of its target detent while it is open on a
 * compact layout. The target, not the animated size, so the camera and the opening rule agree while the sheet moves. */
export function mapSheetInset(open:boolean,detent:SheetDetent|undefined,viewportHeight:number,compact:boolean):number{
  return open&&compact&&detent?sheetHeight(detent,viewportHeight):0;
}
/** Pixels of the map's bottom edge covered by the workspace's open bottom sheet, read from Rockexplorer's own panel
 * host (`data-sheet-detent`). Applications pass nothing: RockDB and Rockdev get the same inset (user 2026-11-19). */
export function mapPanelBottomInset(element:Element|null|undefined):number{
  if(!element||typeof window==='undefined')return 0;
  const panel=element.closest?.('.rockexplorer-workspace')?.querySelector<HTMLElement>('[data-explorer-panel-host]:not([hidden])');
  const sheet=mapSheetInset(Boolean(panel),panel?.dataset?.sheetDetent as SheetDetent|undefined,window.innerHeight,window.matchMedia(COMPACT_MAP_QUERY).matches);
  if(!sheet)return 0;
  const map=element.getBoundingClientRect();
  return Math.max(0,Math.min(map.height,map.bottom-(window.innerHeight-sheet)));
}
function framing(map:LibreMap,bottomInset?:number){
  const canvas=map.getCanvas(),mobile=window.matchMedia(COMPACT_MAP_QUERY).matches;
  const bottom=bottomInset??mapPanelBottomInset(map.getContainer());
  const workspace=map.getContainer().closest('.rockexplorer-workspace');
  const chromeTop=workspace?Number.parseFloat(getComputedStyle(workspace).getPropertyValue('--explorer-top'))||0:0;
  return {canvas,mobile,bottom,padding:fitPadding(canvas.clientWidth,canvas.clientHeight,mobile,bottom,chromeTop)};
}
const mercatorY=(latitude:number)=>{const radians=Math.max(-85.051129,Math.min(85.051129,latitude))*Math.PI/180;
  return (1-Math.log(Math.tan(radians)+1/Math.cos(radians))/Math.PI)/2;};
/** The zoom at which a box fits a screen, with no map engine involved. It gives
 * the same answer as MapLibre's cameraForBounds on an unrotated map. */
export function fittedZoom(box:MapNodeV1['bounds'],width:number,height:number,padding:FitPadding,maximumZoom:number):number|undefined{
  const usableWidth=width-padding.left-padding.right,usableHeight=height-padding.top-padding.bottom;
  if(usableWidth<=0||usableHeight<=0)return undefined;
  const spanX=Math.abs(box[1][0]-box[0][0])/360,spanY=Math.abs(mercatorY(box[0][1])-mercatorY(box[1][1]));
  return Math.min(maximumZoom,Math.log2(usableWidth/(512*spanX)),Math.log2(usableHeight/(512*spanY)));
}
type SectorViewport={west:number;south:number;east:number;north:number};
/** The same available map screen feeds container opening in every renderer. */
export function sectorOpeningViewport<T extends SectorViewport>(view:T,_places:readonly HierarchyPlace[],screen:ContainerScreen&{bottomInset?:number|undefined}):T&{containerScreen:ContainerScreen}{
  return {...view,containerScreen:{width:screen.width,height:Math.max(1,screen.height-(screen.bottomInset??0)),bearing:screen.bearing??0}};
}
export function mapContainerScreen(map:LibreMap,bottomInset=mapPanelBottomInset(map.getContainer?.())):ContainerScreen{
  const canvas=map.getCanvas();
  return {width:canvas.clientWidth,height:Math.max(1,canvas.clientHeight-bottomInset),bearing:map.getBearing()};
}
/** Include screen dimensions so resizing changes both clicks and automatic opening together. */
export function mapHierarchyViewport(map:LibreMap,_places:readonly (HierarchyPlace&{footprint?:GeoJSON.Geometry|null|undefined})[],_bottomInset?:number):MapNodeViewportBoundsV1{
  const bounds=map.getBounds(),chosen=chosenGroups.get(map);
  return {west:bounds.getWest(),south:bounds.getSouth(),east:bounds.getEast(),north:bounds.getNorth(),containerScreen:mapContainerScreen(map,_bottomInset),...(chosen?{chosen}:{})};
}
const chosenGroups=new WeakMap<object,{placeId:string;zoom:number}>();
/** Remember, with the map itself, the group somebody chose and the zoom its selection camera went to (hierarchy.ts
 * `chosen`), or forget it. Every reader of mapHierarchyViewport gets it: the markers, the tints and the pins of places
 * without a position all hold the same group open, whichever component draws them. */
export function chooseMapGroup(map:LibreMap,chosen:{placeId:string;zoom:number}|undefined){
  if(chosen)chosenGroups.set(map,chosen);else chosenGroups.delete(map);
}
export function containerExploreMaximumZoom(kind:keyof typeof MAP_PLACE_EXPANSION_ZOOMS){
  return kind==='SEARCH_AREA'?18:Math.min(18,MAP_PLACE_EXPANSION_ZOOMS[kind]+2);
}
/** Build the same click target for every adapter, including multipart boundaries. The container's opening box
 * (container-zoom.ts containerOpeningBounds: outline, sector parkings, child containers) is the whole frame, so the
 * camera lands where the container and every container above it are open. Adapters pass no extra points. */
export function containerSelection(place:FootprintPlace){
  if(place.kind==='BOULDER'||place.kind==='CLIMBING_FACILITY')return undefined;
  const bounds=containerOpeningBounds(place);
  if(!bounds)return undefined;
  const [[west,south],[east,north]]=bounds;
  const node:MapNodeV1={kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,
    point:[(west+east)/2,(south+north)/2],bounds:[[west,south],[east,north]],
    containerBounds:[[west,south],[east,north]],
    immediateMemberCount:1,underlyingPlaceCount:1,children:[],nextExpansionZoom:Math.floor(MAP_PLACE_EXPANSION_ZOOMS[place.kind])+1};
  return {node,...(place.kind==='SECTOR'?{intent:'access' as const}:{}),maximumZoom:west!==east||south!==north?22:containerExploreMaximumZoom(place.kind)};
}
/** Locate an offscreen object at this neighbourhood scale. Visible objects retain their zoom. */
export const OBJECT_SELECTION_ZOOM=16;
/** Below this zoom a visible object is only a dot among a region's (a deep link, a list or search pick at world or region
 * scale): it opens at OBJECT_SELECTION_ZOOM (e7 for the user, 2026-11-20: a leaf opens framed on its point at its kind's zoom). */
export const OBJECT_CONTEXT_ZOOM=13;
export function placeSelection(place:FootprintPlace):({node:MapNodeV1;maximumZoom:number}&MapExploreOptions)|undefined{
  if(place.kind!=='BOULDER'&&place.kind!=='CLIMBING_FACILITY')return containerSelection(place);
  const coordinate=place.location??place.labelPoint;if(!coordinate)return undefined;
  const point=coordinate.coordinates as [number,number];if(!point.every(Number.isFinite))return undefined;
  const node:MapNodeV1={kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,point,bounds:[point,point],
    immediateMemberCount:1,underlyingPlaceCount:1,children:[],nextExpansionZoom:OBJECT_SELECTION_ZOOM};
  return {node,maximumZoom:OBJECT_SELECTION_ZOOM,intent:'select' as const,
    ...(place.kind==='BOULDER'&&place.parentPlaceId?{boulderParentId:place.parentPlaceId}:{})};
}
export type MapExploreOptions={boulderParentId?:string;hierarchyPlaces?:readonly HierarchyPlace[]|undefined;fitBounds?:boolean;maximumZoom?:number;bottomInset?:number;direction?:'open'|'close';intent?:'select'|'open'|'overview'|'access'};
/** An explicit Approach-tab click. It frames the same owner box as opening the sector. */
export type AccessCameraRequest={key:string|number;placeId:string;place?:FootprintPlace|undefined};
/** Frame the whole sector and all its parkings, even when a parking lies far away: the sector's opening box. */
export function accessSelection(place:FootprintPlace){
  const selection=containerSelection(place);if(!selection)return undefined;
  return {...selection,intent:'access' as const};
}
/** The point may be on screen while the marker is still inside a closed
 * ancestor. Resolve the opening steps once per selection, never on refresh. */
function boulderOpeningZoom(parentId:string,places:readonly HierarchyPlace[],screen:ContainerScreen){
  const byId=new Map(places.map(p=>[p.placeId,p])),seen=new Set<string>();
  let id:string|null=parentId,minimum=0;
  while(id&&!seen.has(id)){
    seen.add(id);
    const parent=byId.get(id);
    if(!parent)return BOULDER_REVEAL_ZOOM;
    const box=containerOpeningBounds(parent),steps=box&&containerZoomSteps(box,screen);
    // Without a measurable box the explicit hierarchy path already opens it.
    if(steps)minimum=Math.max(minimum,steps.open);
    id=parent.parentPlaceId;
  }
  return Math.min(minimum,BOULDER_REVEAL_ZOOM);
}
/** Keep a visible object in context; pan only enough to clear the detail panel. */
export function focusMapObject(map:LibreMap,point:[number,number],bottomInset?:number,minimumZoom=0){
  const {canvas,padding}=framing(map,bottomInset),pixel=map.project(point);
  const visible=pixel.x>=0&&pixel.y>=0&&pixel.x<=canvas.clientWidth&&pixel.y<=canvas.clientHeight;
  const locate=!visible||map.getZoom()<OBJECT_CONTEXT_ZOOM;
  if(locate||map.getZoom()<minimumZoom){map.easeTo({center:point,zoom:Math.max(map.getZoom(),locate?OBJECT_SELECTION_ZOOM:0,minimumZoom),
    offset:[(padding.left-padding.right)/2,(padding.top-padding.bottom)/2],duration:350});return;}
  const x=Math.min(Math.max(pixel.x,padding.left),canvas.clientWidth-padding.right),y=Math.min(Math.max(pixel.y,padding.top),canvas.clientHeight-padding.bottom);
  if(Math.abs(pixel.x-x)>.5||Math.abs(pixel.y-y)>.5)map.panBy([pixel.x-x,pixel.y-y],{duration:300});
}
/** A container opens two discrete steps before its full-screen fit boundary.
 * Closing uses the preceding step. Point-only containers retain a
 * bounded fallback; collision groups still open at their first split. */
export type MapCameraNode=Pick<MapNodeV1,'point'|'bounds'|'containerBounds'|'nextExpansionZoom'>&{kind:'PLACE'|'COUNT_GROUP'|'SINGLE'|'GROUP';area?:unknown};
/** Returns the zoom a container camera goes to, so the caller can hold a chosen group open from there (hierarchy.ts
 * `chosen`). Other cameras return nothing. */
export function exploreMapNode(map:LibreMap,node:MapCameraNode,options:MapExploreOptions={}):number|undefined{
  if(node.nextExpansionZoom===null)return;
  if(options.intent==='select'){
    const minimum=options.boulderParentId?boulderOpeningZoom(options.boulderParentId,options.hierarchyPlaces??[],mapContainerScreen(map,options.bottomInset)):0;
    focusMapObject(map,node.point,options.bottomInset,minimum);return;
  }
  const container=node.kind==='PLACE'||Boolean(node.area)||options.fitBounds===true;
  if(container){const bounds=node.containerBounds??node.bounds,steps=containerZoomSteps(bounds,mapContainerScreen(map,options.bottomInset));
    // Same zoom as the opening rule (whole map width); only the centre moves clear of a desktop side panel.
    const offset:[number,number]=[-mapPanelRightInset(map.getContainer?.())/2,-(options.bottomInset??mapPanelBottomInset(map.getContainer?.()))/2];
    if(steps){const zoom=options.direction==='close'?Math.max(0,Math.min(steps.close,map.getZoom()-.25)):options.intent==='overview'?steps.fitStep:options.intent==='access'?steps.open:Math.max(map.getZoom(),steps.open);
      map.easeTo({center:containerBoundsCenter(bounds),zoom,offset,duration:350});return zoom;}
    const fallback=Math.min(node.nextExpansionZoom,options.maximumZoom??node.nextExpansionZoom);
    const zoom=options.direction==='close'?Math.max(0,Math.min(fallback-.25,map.getZoom()-.25)):options.intent==='overview'||options.intent==='access'?fallback:Math.max(map.getZoom(),fallback);
    map.easeTo({center:node.point,zoom,offset,duration:350});return zoom;}
  const [[west,south],[east,north]]=node.bounds,{canvas,mobile,bottom,padding}=framing(map,options.bottomInset);
  const maximumZoom=options.maximumZoom??node.nextExpansionZoom;
  if(west===east&&south===north){
    const offset:[number,number]=mobile?[0,-Math.min(Math.max(bottom/2,48),canvas.clientHeight*.3)]:[-Math.min(200,canvas.clientWidth*.2),0];
    map.easeTo({center:node.point,zoom:Math.max(map.getZoom(),node.nextExpansionZoom),offset,duration:350});return;
  }
  const camera=map.cameraForBounds([[west,south],[east,north]],{padding,maxZoom:maximumZoom});
  if(!camera)return;
  map.easeTo({...camera,zoom:options.intent==='overview'?(camera.zoom??map.getZoom()):Math.max(map.getZoom(),camera.zoom??map.getZoom(),node.nextExpansionZoom),duration:350});
}
