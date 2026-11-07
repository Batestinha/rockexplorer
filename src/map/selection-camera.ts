import type {Map as LibreMap} from 'maplibre-gl';
import {MAP_PLACE_EXPANSION_ZOOMS,type MapNodeV1,type MapNodeViewportBoundsV1,type HierarchyPlace} from './hierarchy.js';
import {geometryBounds} from './primitives.js';
import type {FootprintPlace} from './container-footprints.js';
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
type SectorViewport={west:number;south:number;east:number;north:number;zoom:number};
/** Compatibility viewport for the alternate map engine. Opening depends only on zoom. */
export function sectorOpeningViewport<T extends SectorViewport>(view:T,_places:readonly (HierarchyPlace&{footprint?:GeoJSON.Geometry|null|undefined})[],_screen:{width:number;height:number;bottomInset?:number|undefined}):T&{sectorOpeningZooms:Record<string,number>}{
  return {...view,sectorOpeningZooms:{}};
}
/** Camera framing never changes the shared container opening thresholds. */
export function mapHierarchyViewport(map:LibreMap,_places:readonly (HierarchyPlace&{footprint?:GeoJSON.Geometry|null|undefined})[],_bottomInset?:number):MapNodeViewportBoundsV1{
  const bounds=map.getBounds();
  return {west:bounds.getWest(),south:bounds.getSouth(),east:bounds.getEast(),north:bounds.getNorth()};
}
export function containerExploreMaximumZoom(kind:keyof typeof MAP_PLACE_EXPANSION_ZOOMS){
  return kind==='SEARCH_AREA'?18:Math.min(18,MAP_PLACE_EXPANSION_ZOOMS[kind]+2);
}
/** Build the same click target for every adapter, including multipart boundaries. */
export function containerSelection(place:FootprintPlace,accessPoints:readonly [number,number][]=[]){
  if(place.kind==='BOULDER')return undefined;
  const bounds=geometryBounds(place.footprint??{type:'Point',coordinates:place.labelPoint?.coordinates??place.location?.coordinates});
  if(!bounds)return undefined;
  const [west,south,east,north]=bounds;
  const node:MapNodeV1={kind:'PLACE',key:`place:${place.placeId}`,placeId:place.placeId,
    point:[(west+east)/2,(south+north)/2],bounds:[[west,south],[east,north]],
    immediateMemberCount:1,underlyingPlaceCount:1,children:[],nextExpansionZoom:Math.floor(MAP_PLACE_EXPANSION_ZOOMS[place.kind])+1};
  return {node:place.kind==='SECTOR'?includeAccessBounds(node,accessPoints):node,maximumZoom:containerExploreMaximumZoom(place.kind)};
}
/** The reference RockDev camera policy, shared by both application adapters. */
export function exploreMapNode(map:LibreMap,node:MapNodeV1,options:{fitBounds?:boolean;maximumZoom?:number;bottomInset?:number}={}){
  if(node.nextExpansionZoom===null)return;
  const [[west,south],[east,north]]=node.bounds,{canvas,mobile,bottom,padding}=framing(map,options.bottomInset);
  if(west===east&&south===north){
    const offset:[number,number]=mobile?[0,-Math.min(Math.max(bottom/2,48),canvas.clientHeight*.3)]:[-Math.min(200,canvas.clientWidth*.2),0];
    map.easeTo({center:node.point,zoom:options.fitBounds?options.maximumZoom??node.nextExpansionZoom:Math.max(map.getZoom(),node.nextExpansionZoom),offset,duration:350});return;
  }
  const camera=map.cameraForBounds([[west,south],[east,north]],{padding,maxZoom:options.maximumZoom??node.nextExpansionZoom});
  if(!camera)return;
  if(options.fitBounds){
    const corners=[[west,south],[east,north],[west,north],[east,south]].map(c=>map.project(c as [number,number]));
    if(corners.every(p=>p.x>=padding.left&&p.x<=canvas.clientWidth-padding.right&&p.y>=padding.top&&p.y<=canvas.clientHeight-padding.bottom)&&map.getZoom()>=(camera.zoom??0))return;
    map.easeTo({...camera,duration:350});return;
  }
  map.easeTo({...camera,zoom:Math.max(camera.zoom??map.getZoom(),node.nextExpansionZoom),duration:350});
}

/** Sector framing includes its access geometry, independent of either adapter. */
export function includeAccessBounds(node:MapNodeV1,points:readonly [number,number][]):MapNodeV1{
 let [[w,s],[e,n]]=node.bounds;
 for(const [x,y] of points){if(!Number.isFinite(x)||!Number.isFinite(y))continue;w=Math.min(w,x);s=Math.min(s,y);e=Math.max(e,x);n=Math.max(n,y);}
 return {...node,bounds:[[w,s],[e,n]]};
}
