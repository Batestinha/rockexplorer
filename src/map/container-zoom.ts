import {geometryBounds} from './primitives.js';
export type ContainerBounds=readonly [readonly [number,number],readonly [number,number]];
/** The map area a container fits into. `rightInset` is the width of a side panel covering the map's right edge:
 * container cameras pan their frame clear of it, while opening thresholds keep using the whole map, so closing the
 * panel never closes what is on screen. */
export type ContainerScreen={width:number;height:number;bearing?:number|undefined;rightInset?:number|undefined};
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
  const target=(zoom:number)=>({center:panelClearCenter(containerBoundsCenter(bounds),zoom,screen),zoom});
  if(steps)return target(direction==='close'?Math.max(0,Math.min(steps.close,currentZoom===undefined?steps.close:currentZoom-CONTAINER_ZOOM_STEP)):Math.max(currentZoom??0,steps.open));
  if(node.nextExpansionZoom===undefined||node.nextExpansionZoom===null)return undefined;
  const fallback=Math.min(maximumZoom,node.nextExpansionZoom);
  return target(direction==='close'?Math.max(0,Math.min(fallback-CONTAINER_ZOOM_STEP,currentZoom===undefined?fallback:currentZoom-CONTAINER_ZOOM_STEP)):Math.max(currentZoom??0,fallback));
}
/** The camera centre that shows `center` in the middle of the map area left of a side panel, at `zoom`.
 * Web Mercator on a map turned to `bearing` (degrees clockwise from north at the top of the screen). */
export function panelClearCenter(center:[number,number],zoom:number,screen:Pick<ContainerScreen,'bearing'|'rightInset'>):[number,number]{
  const inset=screen.rightInset??0;if(!(inset>0)||!Number.isFinite(zoom))return center;
  // The visible area's middle lies inset/2 pixels left of the map's middle; turn that screen offset into world pixels.
  const angle=(screen.bearing??0)*Math.PI/180,dx=-inset/2,scale=512*2**zoom;
  const x=(center[0]+180)/360*scale-dx*Math.cos(angle),y=mercatorY(center[1])*scale-dx*Math.sin(angle);
  return [(((x/scale*360-180)+540)%360)-180,Math.atan(Math.sinh(Math.PI*(1-2*y/scale)))*180/Math.PI];
}

export type OpeningBox=[[number,number],[number,number]];
const unionBox=(a:OpeningBox|undefined,b:OpeningBox|undefined):OpeningBox|undefined=>!a?b:!b?a:
  [[Math.min(a[0][0],b[0][0]),Math.min(a[0][1],b[0][1])],[Math.max(a[1][0],b[1][0]),Math.max(a[1][1],b[1][1])]];
/** Camera only. Never use uncertainty as a boundary, a search hit or an access target.
 * Keep the pin and every part of a partial outline in frame. A tiny spread of
 * child points alone must not zoom past the stated scale of a point-only site. */
export function siteFrame(kind:string,point:[number,number]|undefined,footprint:unknown,radius?:number|null):OpeningBox|undefined{
  const b=geometryBounds(footprint);
  const shape:OpeningBox|undefined=b?[[b[0],b[1]],[b[2],b[3]]]:undefined;
  if(!point||!point.every(Number.isFinite))return shape;
  const [x,y]=point;
  if(!shape&&radius&&radius>0&&Number.isFinite(radius)&&['REGION','AREA','SECTOR'].includes(kind)){
    const dy=radius/111320,dx=dy/Math.max(.08,Math.cos(y*Math.PI/180));
    return [[Math.max(-180,x-dx),Math.max(-90,y-dy)],[Math.min(180,x+dx),Math.min(90,y+dy)]];
  }
  return unionBox(shape,[[x,y],[x,y]]);
}
/** The one box a container opens at, frames on selection and frames on the Approaches action.
 * The owner supplies it with its map record (`openingBounds`): the container's own outline, its sector parkings and
 * the boxes of all its child containers. A parent's box therefore always holds its children's, so a parent is open
 * whenever a child is, and framing a sector with its parkings never closes the area above it (user 2026-11-19).
 * Older records without `openingBounds` use the outline plus a sector's `parkingBounds`. */
export function containerOpeningBounds(place:{kind:string;footprint?:GeoJSON.Geometry|null|undefined;
  labelPoint?:{coordinates:[number,number]}|null|undefined;location?:{coordinates:[number,number]}|null|undefined;
  parkingBounds?:OpeningBox|undefined;openingBounds?:OpeningBox|undefined}):OpeningBox|undefined{
  const own=siteFrame(place.kind,place.labelPoint?.coordinates??place.location?.coordinates,place.footprint);
  return unionBox(unionBox(own,place.kind==='SECTOR'?validBox(place.parkingBounds):undefined),validBox(place.openingBounds));
}
const validBox=(box:OpeningBox|undefined)=>box&&[...box[0],...box[1]].every(Number.isFinite)&&box[0][0]<=box[1][0]&&box[0][1]<=box[1][1]?box:undefined;
