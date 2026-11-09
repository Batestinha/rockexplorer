// Dependency-free approach geometry shared by the Rockdev/RockDB servers and the map layer.
// Approaches keep their authored geometry (which may continue into the sector); everything that
// presents them stops where the path first reaches its sector, so the arrival follows the border
// whenever the sector geometry changes.

export type ApproachPoint=readonly [number,number]|readonly number[];
type PolygonRings=readonly (readonly (readonly number[])[])[];
export type SectorPolygon={type:'Polygon';coordinates:PolygonRings}|{type:'MultiPolygon';coordinates:readonly PolygonRings[]};
export type ApproachArrival={coordinate:[number,number];edge:number;fraction:number};

const EARTH_RADIUS_METRES=6_371_008.8;
function metres(a:ApproachPoint,b:ApproachPoint){
  const toRadians=Math.PI/180,f1=a[1]!*toRadians,f2=b[1]!*toRadians,df=f2-f1,dl=(b[0]!-a[0]!)*toRadians;
  const h=Math.sin(df/2)**2+Math.cos(f1)*Math.cos(f2)*Math.sin(dl/2)**2;
  return 2*EARTH_RADIUS_METRES*Math.asin(Math.min(1,Math.sqrt(h)));
}
function project(points:readonly ApproachPoint[],point:ApproachPoint){
  let best:{coordinate:[number,number];edge:number;distance:number}|undefined;const x=Math.cos(point[1]!*Math.PI/180);
  for(let edge=0;edge<points.length-1;edge++){
    const a=points[edge]!,b=points[edge+1]!,dx=(b[0]!-a[0]!)*x,dy=b[1]!-a[1]!,length=dx*dx+dy*dy,
      t=length?Math.max(0,Math.min(1,((point[0]!-a[0]!)*x*dx+(point[1]!-a[1]!)*dy)/length)):0,
      coordinate:[number,number]=[a[0]!+t*(b[0]!-a[0]!),a[1]!+t*(b[1]!-a[1]!)],distance=metres(coordinate,point);
    if(!best||distance<best.distance)best={coordinate,edge,distance};
  }
  return best;
}
/** Inside the sector or on its border (holes are outside; 2 cm absorbs coordinate roundoff). */
export function pointReachesSector(polygon:SectorPolygon,point:ApproachPoint):boolean{
  if(polygon.type==='MultiPolygon')return polygon.coordinates.some(coordinates=>pointReachesSector({type:'Polygon',coordinates},point));
  if(polygon.coordinates.some(ring=>ring.length>1&&(project(ring,point)?.distance??Infinity)<=.02))return true;
  const inside=(ring:readonly (readonly number[])[])=>{let contained=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[i]!,b=ring[j]!;
      if((a[1]!>point[1]!)!==(b[1]!>point[1]!)&&point[0]!<(b[0]!-a[0]!)*(point[1]!-a[1]!)/(b[1]!-a[1]!)+a[0]!)contained=!contained;
    }return contained;};
  return inside(polygon.coordinates[0]!)&&!polygon.coordinates.slice(1).some(inside);
}
/** Where the path first reaches the sector: its first crossing of the border, or its first vertex on or
 * inside it. A path that starts inside, or never reaches the sector, has no arrival. */
export function approachSectorArrival(polygon:SectorPolygon,coordinates:readonly ApproachPoint[]):ApproachArrival|undefined{
  const rings=polygon.type==='MultiPolygon'?polygon.coordinates.flat():polygon.coordinates;
  if(coordinates.length<2||!rings[0]?.length||pointReachesSector(polygon,coordinates[0]!))return undefined;
  for(let edge=0;edge<coordinates.length-1;edge++){
    const a=coordinates[edge]!,b=coordinates[edge+1]!,rx=b[0]!-a[0]!,ry=b[1]!-a[1]!;let fraction:number|undefined;
    for(const ring of rings)for(let i=0;i<ring.length-1;i++){
      const c=ring[i]!,d=ring[i+1]!,sx=d[0]!-c[0]!,sy=d[1]!-c[1]!,denominator=rx*sy-ry*sx;if(denominator===0)continue;
      const t=((c[0]!-a[0]!)*sy-(c[1]!-a[1]!)*sx)/denominator,u=((c[0]!-a[0]!)*ry-(c[1]!-a[1]!)*rx)/denominator;
      if(t>=0&&t<=1&&u>=0&&u<=1&&(fraction===undefined||t<fraction))fraction=t;
    }
    if(fraction===undefined&&pointReachesSector(polygon,b))fraction=1;
    if(fraction!==undefined)return {edge,fraction,coordinate:fraction===1?[b[0]!,b[1]!]:[a[0]!+fraction*rx,a[1]!+fraction*ry]};
  }
  return undefined;
}
/** Cut a line at an arrival point that lies on it (first occurrence along the line). A line that does not
 * pass within the tolerance of the point is returned whole with reached=false. */
export function clipLineAtArrival<T extends ApproachPoint>(coordinates:readonly T[],arrival:ApproachPoint,toleranceMetres=.05):{coordinates:[number,number][];reached:boolean;lastVertex:number}{
  const copy=(c:ApproachPoint):[number,number]=>[c[0]!,c[1]!];const x=Math.cos(arrival[1]!*Math.PI/180);
  for(let edge=0;edge<coordinates.length-1;edge++){
    const a=coordinates[edge]!,b=coordinates[edge+1]!,dx=(b[0]!-a[0]!)*x,dy=b[1]!-a[1]!,length=dx*dx+dy*dy,
      t=length?Math.max(0,Math.min(1,((arrival[0]!-a[0]!)*x*dx+(arrival[1]!-a[1]!)*dy)/length)):0;
    if(metres([a[0]!+t*(b[0]!-a[0]!),a[1]!+t*(b[1]!-a[1]!)],arrival)>toleranceMetres)continue;
    const kept=coordinates.slice(0,edge+1).map(copy);
    if(metres(kept.at(-1)!,arrival)>1e-3)kept.push(copy(arrival));
    if(kept.length<2)kept.push(copy(arrival));
    return {coordinates:kept,reached:true,lastVertex:kept.length-1};
  }
  return {coordinates:coordinates.map(copy),reached:false,lastVertex:coordinates.length-1};
}
/** Length in metres along a line. */
export function lineMetres(coordinates:readonly ApproachPoint[]){
  let total=0;for(let i=1;i<coordinates.length;i++)total+=metres(coordinates[i-1]!,coordinates[i]!);return total;
}

/** Drop short spurs: a vertex with a leg under `spurMetres` where the path turns back on itself (sharper than
 * `angleDegrees`). Snapping an imported line to the way network leaves such hooks at its ends; a real switchback has
 * longer legs and stays. The first and last vertices are kept. */
export function withoutSpurs(coordinates:readonly ApproachPoint[],spurMetres=15,angleDegrees=60):[number,number][]{
  const line=coordinates.map(c=>[c[0]!,c[1]!] as [number,number]);
  for(let changed=true;changed&&line.length>2;){
    changed=false;
    for(let i=1;i<line.length-1;i++){
      const a=line[i-1]!,p=line[i]!,b=line[i+1]!,ap=metres(a,p),pb=metres(p,b);
      if(Math.min(ap,pb)>spurMetres||!ap||!pb){if(ap&&pb)continue;line.splice(i,1);changed=true;break;}
      const x=Math.cos(p[1]*Math.PI/180),ux=(a[0]-p[0])*x,uy=a[1]-p[1],vx=(b[0]-p[0])*x,vy=b[1]-p[1];
      const angle=Math.acos(Math.max(-1,Math.min(1,(ux*vx+uy*vy)/Math.hypot(ux,uy)/Math.hypot(vx,vy))))*180/Math.PI;
      if(angle<angleDegrees){line.splice(i,1);changed=true;break;}
    }
  }
  return line;
}
/** A path that stops short of its sector: cut where it comes nearest the border and join it there by the shortest
 * straight step, so the approach always meets the sector's current edge. Gaps wider than `maxGapMetres` are left. */
export function meetSectorEdge(polygon:SectorPolygon,coordinates:readonly ApproachPoint[],maxGapMetres=150):[number,number][]|undefined{
  const rings=polygon.type==='MultiPolygon'?polygon.coordinates.flat():polygon.coordinates;
  if(coordinates.length<2||!rings.length)return undefined;
  let best:{vertex:number;distance:number;edge:[number,number]}|undefined;
  for(let i=0;i<coordinates.length;i++){
    for(const ring of rings){const found=ring.length>1?project(ring,coordinates[i]!):undefined;
      if(found&&(!best||found.distance<best.distance-1e-6))best={vertex:i,distance:found.distance,edge:found.coordinate};}
  }
  if(!best||best.distance>maxGapMetres)return undefined;
  const kept=coordinates.slice(0,best.vertex+1).map(c=>[c[0]!,c[1]!] as [number,number]);
  if(best.distance>1e-3)kept.push(best.edge);
  return kept.length>=2?kept:undefined;
}
