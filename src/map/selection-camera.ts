import type {Map as LibreMap} from 'maplibre-gl';
import {MAP_PLACE_EXPANSION_ZOOMS,type MapNodeV1} from './hierarchy.js';
export function containerExploreMaximumZoom(kind:keyof typeof MAP_PLACE_EXPANSION_ZOOMS){
  return kind==='SEARCH_AREA'?18:Math.min(18,MAP_PLACE_EXPANSION_ZOOMS[kind]+2);
}
/** The reference RockDev camera policy, shared by both application adapters. */
export function exploreMapNode(map:LibreMap,node:MapNodeV1,options:{fitBounds?:boolean;maximumZoom?:number;bottomInset?:number}={}){
  if(node.nextExpansionZoom===null)return;
  const [[west,south],[east,north]]=node.bounds,canvas=map.getCanvas();
  const mobile=window.matchMedia('(max-width:800px), (max-width:1000px) and (max-height:500px)').matches;
  const host=map.getContainer().closest('.rockexplorer-workspace');
  const panel=host?.querySelector<HTMLElement>('[data-explorer-panel-host]:not([hidden])');
  const bottom=options.bottomInset??(mobile&&panel?panel.getBoundingClientRect().height+4:0);
  if(west===east&&south===north){
    const offset:[number,number]=mobile?[0,-Math.min(Math.max(bottom/2,48),canvas.clientHeight*.3)]:[-Math.min(200,canvas.clientWidth*.2),0];
    map.easeTo({center:node.point,zoom:options.fitBounds?options.maximumZoom??node.nextExpansionZoom:Math.max(map.getZoom(),node.nextExpansionZoom),offset,duration:350});return;
  }
  const padding=mobile?{left:24,right:24,top:40,bottom:Math.min(bottom+24,canvas.clientHeight*.45)}:
    {left:48,right:Math.min(440,canvas.clientWidth*.4),top:56,bottom:56};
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
