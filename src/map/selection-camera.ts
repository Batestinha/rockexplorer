import type {Map as LibreMap} from 'maplibre-gl';
import {MAP_PLACE_EXPANSION_ZOOMS,type MapNodeV1,type MapNodeViewportBoundsV1,type HierarchyPlace} from './hierarchy.js';
import {geometryBounds} from './primitives.js';
import type {FootprintPlace} from './container-footprints.js';
type KnownFrame={bounds:MapNodeV1['bounds'];padding:{left:number;right:number;top:number;bottom:number};width:number;height:number};
const exploredBounds=new WeakMap<LibreMap,Map<string,KnownFrame>>();
function framing(map:LibreMap,bottomInset?:number){
  const canvas=map.getCanvas(),mobile=window.matchMedia('(max-width:800px), (max-width:1000px) and (max-height:500px)').matches;
  const panel=map.getContainer().closest('.rockexplorer-workspace')?.querySelector<HTMLElement>('[data-explorer-panel-host]:not([hidden])');
  const bottom=bottomInset??(mobile&&panel?panel.getBoundingClientRect().height:0);
  const workspace=map.getContainer().closest('.rockexplorer-workspace');
  const chromeTop=workspace?Number.parseFloat(getComputedStyle(workspace).getPropertyValue('--explorer-top'))||0:0;
  return {canvas,mobile,bottom,padding:mobile?{left:24,right:24,top:Math.max(40,chromeTop+12),bottom:Math.min(bottom+24,canvas.clientHeight*.45)}:
    {left:48,right:Math.min(440,canvas.clientWidth*.4),top:56,bottom:56}};
}
/** Use the same fitted camera for automatic opening as for clicking. Retain
 * observed access bounds while browsing, without fetching closed-sector data. */
export function mapHierarchyViewport(map:LibreMap,places:readonly (HierarchyPlace&{footprint?:GeoJSON.Geometry|null|undefined})[],bottomInset?:number):MapNodeViewportBoundsV1{
  const bounds=map.getBounds(),{padding,canvas}=framing(map,bottomInset),known=exploredBounds.get(map),sectorOpeningZooms:Record<string,number>={};
  for(const place of places){if(place.kind!=='SECTOR'||map.getZoom()<12)continue;
    const extent=geometryBounds(place.footprint),previous=known?.get(place.placeId),box=previous?.bounds??(extent?[[extent[0],extent[1]],[extent[2],extent[3]]] as MapNodeV1['bounds']:undefined);
    if(!box)continue;
    if(box[0][0]>bounds.getEast()||box[1][0]<bounds.getWest()||box[0][1]>bounds.getNorth()||box[1][1]<bounds.getSouth())continue;
    const sameSize=previous?.width===canvas.clientWidth&&previous.height===canvas.clientHeight;
    const camera=map.cameraForBounds(box,{padding:sameSize?previous.padding:padding,maxZoom:containerExploreMaximumZoom('SECTOR')});
    if(camera?.zoom!==undefined)sectorOpeningZooms[place.placeId]=camera.zoom;
  }
  return {west:bounds.getWest(),south:bounds.getSouth(),east:bounds.getEast(),north:bounds.getNorth(),sectorOpeningZooms};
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
  if(options.fitBounds&&node.kind==='PLACE'){
    const known=exploredBounds.get(map)??new Map();known.delete(node.placeId);known.set(node.placeId,{bounds:node.bounds,padding,width:canvas.clientWidth,height:canvas.clientHeight});
    if(known.size>64)known.delete(known.keys().next().value!);exploredBounds.set(map,known);
  }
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
