import type {Map as LibreMap} from 'maplibre-gl';
import {MAP_PLACE_EXPANSION_ZOOMS,type MapNodeV1,type MapNodeViewportBoundsV1,type HierarchyPlace} from './hierarchy.js';
import type {FootprintPlace} from './container-footprints.js';
import type {ExplorerAccess} from './access-presentation.js';
import {containerBoundsCenter,containerZoomSteps,containerOpeningBounds,type ContainerScreen} from './container-zoom.js';
const COMPACT_MAP_QUERY='(max-width:800px), (max-width:1000px) and (max-height:500px)';
type FitPadding={left:number;right:number;top:number;bottom:number};
function fitPadding(width:number,height:number,mobile:boolean,bottom:number,chromeTop=0):FitPadding{
  return mobile?{left:24,right:24,top:Math.max(40,chromeTop+12),bottom:Math.min(bottom+24,height*.45)}:
    {left:72,right:Math.min(440,width*.4),top:88,bottom:72};
}
function framing(map:LibreMap,bottomInset?:number){
  const canvas=map.getCanvas(),mobile=window.matchMedia(COMPACT_MAP_QUERY).matches;
  const panel=map.getContainer().closest('.rockexplorer-workspace')?.querySelector<HTMLElement>('[data-explorer-panel-host]:not([hidden])');
  const bottom=bottomInset??(mobile&&panel?panel.getBoundingClientRect().height:0);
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
export function mapContainerScreen(map:LibreMap,bottomInset=0):ContainerScreen{
  const canvas=map.getCanvas();
  return {width:canvas.clientWidth,height:Math.max(1,canvas.clientHeight-bottomInset),bearing:map.getBearing()};
}
/** Include screen dimensions so resizing changes both clicks and automatic opening together. */
export function mapHierarchyViewport(map:LibreMap,_places:readonly (HierarchyPlace&{footprint?:GeoJSON.Geometry|null|undefined})[],_bottomInset?:number):MapNodeViewportBoundsV1{
  const bounds=map.getBounds();
  return {west:bounds.getWest(),south:bounds.getSouth(),east:bounds.getEast(),north:bounds.getNorth(),containerScreen:mapContainerScreen(map,_bottomInset)};
}
export function containerExploreMaximumZoom(kind:keyof typeof MAP_PLACE_EXPANSION_ZOOMS){
  return kind==='SEARCH_AREA'?18:Math.min(18,MAP_PLACE_EXPANSION_ZOOMS[kind]+2);
}
/** Build the same click target for every adapter, including multipart boundaries. The declared container
 * footprint and linked parkings govern a sector's single opening boundary. */
export function containerSelection(place:FootprintPlace,accessPoints:readonly [number,number][]=[]){
  if(place.kind==='BOULDER'||place.kind==='CLIMBING_FACILITY')return undefined;
  const bounds=containerOpeningBounds(place);
  if(!bounds)return undefined;
  const [[west,south],[east,north]]=bounds;
  const node:MapNodeV1={kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,
    point:[(west+east)/2,(south+north)/2],bounds:[[west,south],[east,north]],
    containerBounds:[[west,south],[east,north]],
    immediateMemberCount:1,underlyingPlaceCount:1,children:[],nextExpansionZoom:Math.floor(MAP_PLACE_EXPANSION_ZOOMS[place.kind])+1};
  const framed=includeAccessBounds(node,accessPoints,place.kind==='SECTOR'?Infinity:ACCESS_FRAME_REACH_METRES),[[w,s],[e,n]]=framed.bounds;
  return {node:place.kind==='SECTOR'?{...framed,containerBounds:framed.bounds}:framed,
    ...(place.kind==='SECTOR'?{intent:'access' as const}:{}),maximumZoom:w!==e||s!==n?22:containerExploreMaximumZoom(place.kind)};
}
/** Locate an offscreen object at this neighbourhood scale. Visible objects retain their zoom. */
export const OBJECT_SELECTION_ZOOM=16;
export function placeSelection(place:FootprintPlace,accessPoints:readonly [number,number][]=[]):({node:MapNodeV1;maximumZoom:number}&MapExploreOptions)|undefined{
  if(place.kind!=='BOULDER'&&place.kind!=='CLIMBING_FACILITY')return containerSelection(place,accessPoints);
  const coordinate=place.location??place.labelPoint;if(!coordinate)return undefined;
  const point=coordinate.coordinates as [number,number];if(!point.every(Number.isFinite))return undefined;
  const node:MapNodeV1={kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,point,bounds:[point,point],
    immediateMemberCount:1,underlyingPlaceCount:1,children:[],nextExpansionZoom:OBJECT_SELECTION_ZOOM};
  return {node,maximumZoom:OBJECT_SELECTION_ZOOM,intent:'select' as const};
}
export type MapExploreOptions={fitBounds?:boolean;maximumZoom?:number;bottomInset?:number;direction?:'open'|'close';intent?:'select'|'open'|'overview'|'access'};
/** An explicit Approach-tab click. Undefined points mean its access is still loading. */
export type AccessCameraRequest={key:string|number;placeId:string;place?:FootprintPlace|undefined;points:readonly [number,number][]|undefined};
/** Frame the whole sector and all its parkings, even when a parking lies far away.
 * Sector selection uses this same frame, including when it needs to zoom out. */
export function accessSelection(place:FootprintPlace,points:readonly [number,number][]){
  const selection=containerSelection(place);if(!selection)return undefined;
  const node=includeAccessBounds(selection.node,points,Infinity);
  return {...selection,node:{...node,containerBounds:node.bounds},intent:'access' as const};
}
/** Keep a visible object in context; pan only enough to clear the detail panel. */
export function focusMapObject(map:LibreMap,point:[number,number],bottomInset?:number){
  const {canvas,padding}=framing(map,bottomInset),pixel=map.project(point);
  const visible=pixel.x>=0&&pixel.y>=0&&pixel.x<=canvas.clientWidth&&pixel.y<=canvas.clientHeight;
  if(!visible){map.easeTo({center:point,zoom:Math.max(map.getZoom(),OBJECT_SELECTION_ZOOM),
    offset:[(padding.left-padding.right)/2,(padding.top-padding.bottom)/2],duration:350});return;}
  const x=Math.min(Math.max(pixel.x,padding.left),canvas.clientWidth-padding.right),y=Math.min(Math.max(pixel.y,padding.top),canvas.clientHeight-padding.bottom);
  if(Math.abs(pixel.x-x)>.5||Math.abs(pixel.y-y)>.5)map.panBy([pixel.x-x,pixel.y-y],{duration:300});
}
/** The access a container open keeps in view: every parking and the start of every approach line, not
 * the lines themselves, since a winding trail must not push the frame out. Pass the container's own access. */
export function accessFramePoints(access:Pick<ExplorerAccess,'parkings'|'lines'>|undefined):[number,number][]{
  if(!access)return [];
  return [...access.parkings.map(parking=>parking.coordinate),
    ...access.lines.flatMap(line=>line.coordinates.length?[line.coordinates[0]!]:[])];
}
/** A container opens two discrete steps before its full-screen fit boundary.
 * Closing uses the preceding step. Point-only containers retain a
 * bounded fallback; collision groups still open at their first split. */
export type MapCameraNode=Pick<MapNodeV1,'point'|'bounds'|'containerBounds'|'nextExpansionZoom'>&{kind:'PLACE'|'COUNT_GROUP'|'SINGLE'|'GROUP';area?:unknown};
export function exploreMapNode(map:LibreMap,node:MapCameraNode,options:MapExploreOptions={}){
  if(node.nextExpansionZoom===null)return;
  if(options.intent==='select'){focusMapObject(map,node.point,options.bottomInset);return;}
  const container=node.kind==='PLACE'||Boolean(node.area)||options.fitBounds===true;
  if(container){const bounds=node.containerBounds??node.bounds,steps=containerZoomSteps(bounds,mapContainerScreen(map,options.bottomInset));
    if(steps){map.easeTo({center:containerBoundsCenter(bounds),zoom:options.direction==='close'?Math.max(0,Math.min(steps.close,map.getZoom()-.25)):options.intent==='overview'?steps.fitStep:options.intent==='access'?steps.open:Math.max(map.getZoom(),steps.open),
      offset:[0,-(options.bottomInset??0)/2],duration:350});return;}
    const fallback=Math.min(node.nextExpansionZoom,options.maximumZoom??node.nextExpansionZoom);
    map.easeTo({center:node.point,zoom:options.direction==='close'?Math.max(0,Math.min(fallback-.25,map.getZoom()-.25)):options.intent==='overview'||options.intent==='access'?fallback:Math.max(map.getZoom(),fallback),offset:[0,-(options.bottomInset??0)/2],duration:350});return;}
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

/** Container framing includes its access points, independent of either adapter. */
/** Access farther than this from the container is not framed: one misplaced parking must not zoom an open far out
 * (it still shows on the map). 1e, 2026-11-10. */
export const ACCESS_FRAME_REACH_METRES=3000;
export function includeAccessBounds(node:MapNodeV1,points:readonly [number,number][],reachMetres=ACCESS_FRAME_REACH_METRES):MapNodeV1{
 const [[w0,s0],[e0,n0]]=node.bounds;let [[w,s],[e,n]]=node.bounds;
 for(const [x,y] of points){if(!Number.isFinite(x)||!Number.isFinite(y))continue;
  const dx=Math.max(w0-x,0,x-e0)*111_320*Math.cos(y*Math.PI/180),dy=Math.max(s0-y,0,y-n0)*111_320;
  if(Math.hypot(dx,dy)>reachMetres)continue;
  w=Math.min(w,x);s=Math.min(s,y);e=Math.max(e,x);n=Math.max(n,y);}
 return {...node,bounds:[[w,s],[e,n]]};
}
