import type {ExpressionSpecification} from 'maplibre-gl';
import {localRoad,roadClasses,roadCasingWidth} from './road-classes.js';
export function mapWayWidth(highway:ExpressionSpecification,casing=false):ExpressionSpecification{
  const scale=['match',highway,...roadClasses.flatMap(road=>[[...road.highways],road.width/localRoad.width]),1];
  return ['interpolate',['linear'],['zoom'],...[[6,.6,1.4],[8,.8,1.6],[12,1.4,2],[14,localRoad.width,roadCasingWidth],[18,4,3]].flatMap(([zoom,width,edge])=>[zoom,['+',['*',width,scale],casing?edge:0]])] as ExpressionSpecification;
}
export function geometryBounds(geometry:unknown):[number,number,number,number]|null{
  if(!geometry||typeof geometry!=='object'||!('coordinates' in geometry))return null;
  let bounds:[number,number,number,number]|null=null;
  const visit=(coordinates:unknown,depth=0):void=>{
    if(!Array.isArray(coordinates)||depth>5)return;
    if(typeof coordinates[0]==='number'&&typeof coordinates[1]==='number'){
      const [x,y]=coordinates as [number,number];if(!Number.isFinite(x)||!Number.isFinite(y))return;
      bounds=bounds?[Math.min(bounds[0],x),Math.min(bounds[1],y),Math.max(bounds[2],x),Math.max(bounds[3],y)]:[x,y,x,y];
    }else for(const child of coordinates)visit(child,depth+1);
  };visit(geometry.coordinates);return bounds;
}
/** Deterministic bounded tile plan, also used to estimate and resume downloads. */
export function normalizeMapBounds(bounds:readonly [number,number,number,number]):[number,number,number,number]{
  const [west,south,east,north]=bounds;
  if(!bounds.every(Number.isFinite)||west>=east||south>=north)throw Error('Invalid map bounds');
  const wrap=(n:number)=>((n+180)%360+360)%360-180;
  return [east-west>=360?-180:wrap(west),Math.max(-85.05112878,south),east-west>=360?180:wrap(east),Math.min(85.05112878,north)];
}
/** A wrapped map may cover several copies of the earth. Provider queries use
 * one world or at most two ordered boxes on either side of the dateline. */
export function mapQueryBounds(bounds:readonly [number,number,number,number],maximumLatitude=85.05112878):Array<[number,number,number,number]>{
  const [w,s,e,n]=normalizeMapBounds(bounds),south=Math.max(-maximumLatitude,s),north=Math.min(maximumLatitude,n);
  if(south>=north)return [];
  return (w<e?[[w,south,e,north]]:[[w,south,180,north],[-180,south,e,north]])
    .filter(box=>box[0]!<box[2]!) as Array<[number,number,number,number]>;
}
export function planTiles(bounds:readonly [number,number,number,number],minzoom:number,maxzoom:number,maximum=12000){
  const [w,s,e,n]=bounds;if(!bounds.every(Number.isFinite)||w< -180||w>180||e< -180||e>180||s< -85.051129||n>85.051129||w===e||s>=n)throw Error('Invalid map bounds');
  if(!Number.isInteger(minzoom)||!Number.isInteger(maxzoom)||minzoom<0||maxzoom>24||minzoom>maxzoom||!Number.isSafeInteger(maximum)||maximum<1)throw Error('Invalid map zoom range');
  const plan:Array<{z:number;x:number;y:number}>=[],seen=new Set<string>();
  const latitudeY=(lat:number,count:number)=>(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*count;
  for(let z=minzoom;z<=maxzoom;z++){const count=2**z,clamp=(v:number)=>Math.max(0,Math.min(count-1,Math.floor(v)));
    const y0=clamp(latitudeY(n,count)),y1=clamp(latitudeY(s,count));
    for(const [west,east] of w<e?[[w,e]]:[[w,180],[-180,e]]){
      const x0=clamp((west!+180)/360*count),x1=clamp((east!+180)/360*count);
      if((x1-x0+1)*(y1-y0+1)>maximum)throw Error('Choose a smaller area or a lower detail level');
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const key=z+'/'+x+'/'+y;if(seen.has(key))continue;
        if(plan.length>=maximum)throw Error('Choose a smaller area or a lower detail level');seen.add(key);plan.push({z,x,y});}
    }
  }return plan;
}
