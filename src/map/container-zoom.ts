import {geometryBounds} from './primitives.js';
export type ContainerBounds=readonly [readonly [number,number],readonly [number,number]];
export type ContainerScreen={width:number;height:number;bearing?:number|undefined};
/** The discrete camera step used when opening or closing a container. */
export const CONTAINER_ZOOM_STEP=.25;
const MAX_ZOOM=22;
const mercatorY=(latitude:number)=>{
  const radians=Math.max(-85.05112878,Math.min(85.05112878,latitude))*Math.PI/180;
  return (1-Math.log(Math.tan(radians)+1/Math.cos(radians))/Math.PI)/2;
};
const longitudeSpan=(bounds:ContainerBounds)=>bounds[1][0]>=bounds[0][0]?bounds[1][0]-bounds[0][0]:bounds[1][0]-bounds[0][0]+360;
/** Fit the complete bounds to the map's available screen, independent of panning.
 * Rotation changes the projected width/height; a wrapped box keeps its short date-line span. */
export function containerZoomSteps(bounds:ContainerBounds,screen:ContainerScreen){
  if(![...bounds[0],...bounds[1],screen.width,screen.height,screen.bearing??0].every(Number.isFinite)||screen.width<=0||screen.height<=0)return undefined;
  const x=longitudeSpan(bounds)/360,y=Math.abs(mercatorY(bounds[0][1])-mercatorY(bounds[1][1]));
  if(x===0&&y===0)return undefined;
  const angle=(screen.bearing??0)*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
  const width=x*c+y*s,height=x*s+y*c;
  const fit=Math.min(Math.log2(screen.width/(512*width)),Math.log2(screen.height/(512*height)));
  if(!Number.isFinite(fit))return undefined;
  // A URL/camera round trip must not put an exact step on opposite sides of the boundary.
  const fitStep=Math.floor((fit+1e-7)/CONTAINER_ZOOM_STEP)*CONTAINER_ZOOM_STEP;
  const clamp=(zoom:number)=>Math.max(0,Math.min(MAX_ZOOM,zoom));
  // Open two camera steps before full fit; the preceding step closes it again.
  const open=clamp(fitStep-2*CONTAINER_ZOOM_STEP);
  return {fit,fitStep:clamp(fitStep),open,close:clamp(open-CONTAINER_ZOOM_STEP)};
}
/** Mercator midpoint: centring a tall box by arithmetic latitude would clip one end early. */
export function containerBoundsCenter(bounds:ContainerBounds):[number,number]{
  const longitude=bounds[0][0]+longitudeSpan(bounds)/2,y=(mercatorY(bounds[0][1])+mercatorY(bounds[1][1]))/2;
  return [((longitude+540)%360)-180,Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI];
}
export function containerCamera(node:{bounds:ContainerBounds;containerBounds?:ContainerBounds|undefined;nextExpansionZoom?:number|null|undefined},screen:ContainerScreen,direction:'open'|'close'='open',maximumZoom=22,currentZoom?:number){
  const bounds=node.containerBounds??node.bounds,steps=containerZoomSteps(bounds,screen);
  if(steps)return {center:containerBoundsCenter(bounds),zoom:direction==='close'?Math.max(0,Math.min(steps.close,currentZoom===undefined?steps.close:currentZoom-CONTAINER_ZOOM_STEP)):Math.max(currentZoom??0,steps.open)};
  if(node.nextExpansionZoom===undefined||node.nextExpansionZoom===null)return undefined;
  const fallback=Math.min(maximumZoom,node.nextExpansionZoom);
  return {center:containerBoundsCenter(bounds),zoom:direction==='close'?Math.max(0,Math.min(fallback-CONTAINER_ZOOM_STEP,currentZoom===undefined?fallback:currentZoom-CONTAINER_ZOOM_STEP)):Math.max(currentZoom??0,fallback)};
}

/** Sector opening and the Approaches action frame the same complete sector and
 * linked parkings. The owner supplies these four numbers with its map record. */
export function containerOpeningBounds(place:{kind:string;footprint?:GeoJSON.Geometry|null|undefined;
  labelPoint?:{coordinates:[number,number]}|null|undefined;location?:{coordinates:[number,number]}|null|undefined;
  parkingBounds?:[[number,number],[number,number]]|undefined}):[[number,number],[number,number]]|undefined{
  const box=geometryBounds(place.footprint??{type:'Point',coordinates:place.labelPoint?.coordinates??place.location?.coordinates});
  if(!box)return undefined;
  const parking=place.kind==='SECTOR'?place.parkingBounds:undefined;
  return parking?[[Math.min(box[0],parking[0][0]),Math.min(box[1],parking[0][1])],
    [Math.max(box[2],parking[1][0]),Math.max(box[3],parking[1][1])]]:[[box[0],box[1]],[box[2],box[3]]];
}
