import type {ExpressionSpecification} from 'maplibre-gl';
export function mapWayWidth(highway:ExpressionSpecification,casing=false):ExpressionSpecification{
  const scale=['match',highway,['motorway','motorway_link','trunk','trunk_link','primary','primary_link'],1.6,
    ['secondary','secondary_link','tertiary','tertiary_link'],1.4,'track',1.2,1];
  return ['interpolate',['linear'],['zoom'],...[[6,.75,.6],[8,.95,.7],[12,1.7,1.1],[14,2.5,1.4],[18,5,1.8]].flatMap(([zoom,width,edge])=>[zoom,['+',['*',width,scale],casing?edge:0]])] as ExpressionSpecification;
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
export function planTiles(bounds:readonly [number,number,number,number],minzoom:number,maxzoom:number,maximum=12000){
  const [w,s,e,n]=bounds;if(!bounds.every(Number.isFinite)||w< -180||e>180||s< -85.051129||n>85.051129||w>=e||s>=n)throw Error('Invalid map bounds');
  if(!Number.isInteger(minzoom)||!Number.isInteger(maxzoom)||minzoom<0||maxzoom>24||minzoom>maxzoom||!Number.isSafeInteger(maximum)||maximum<1)throw Error('Invalid map zoom range');
  const plan:Array<{z:number;x:number;y:number}>=[];const latitudeY=(lat:number,count:number)=>(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*count;
  for(let z=minzoom;z<=maxzoom;z++){const count=2**z,clamp=(v:number)=>Math.max(0,Math.min(count-1,Math.floor(v)));
    const x0=clamp((w+180)/360*count),x1=clamp((e+180)/360*count),y0=clamp(latitudeY(n,count)),y1=clamp(latitudeY(s,count));
    if(plan.length+(x1-x0+1)*(y1-y0+1)>maximum)throw Error('Choose a smaller area or a lower detail level');
    for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)plan.push({z,x,y});
  }return plan;
}
