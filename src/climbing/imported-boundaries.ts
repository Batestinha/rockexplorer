import polygonClipping from 'polygon-clipping';
import type {ClimbingRecord} from './model.js';

type Point=[number,number];
type Polygon=Point[][];
type Multi=Polygon[];
const container=(r:ClimbingRecord)=>['SECTOR','AREA','REGION'].includes(r.kind);
const ringArea=(ring:Point[])=>Math.abs(ring.slice(1).reduce((sum,p,i)=>sum+ring[i]![0]*p[1]-p[0]*ring[i]![1],0)/2);
const area=(polygons:Multi)=>polygons.reduce((sum,p)=>sum+ringArea(p[0]!)-p.slice(1).reduce((n,r)=>n+ringArea(r),0),0);
const cross=(a:Point,b:Point,c:Point)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const on=(a:Point,b:Point,p:Point)=>cross(a,b,p)===0&&p[0]>=Math.min(a[0],b[0])&&p[0]<=Math.max(a[0],b[0])&&p[1]>=Math.min(a[1],b[1])&&p[1]<=Math.max(a[1],b[1]);
const intersects=(a:Point,b:Point,c:Point,d:Point)=>
  cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);
function simple(ring:Point[]){
  for(let i=0;i<ring.length-1;i++)for(let j=i+2;j<ring.length-1;j++){
    if(i===0&&j===ring.length-2)continue;
    if(intersects(ring[i]!,ring[i+1]!,ring[j]!,ring[j+1]!))return false;
  }
  return ringArea(ring)>0;
}
/** Normalize longitude for comparisons, not for storage. This also recognises
 * a continuous date-line polygon represented as two GeoJSON pieces. */
function shape(record:ClimbingRecord,anchor:number):Multi|null{
  const f=record.spatial.footprint;if(!f)return null;
  const polygons=f.type==='Polygon'?[f.coordinates]:f.coordinates;
  if(polygons.flat(2).length>4096)throw Error('source_boundary_vertex_bound:'+record.id);
  return polygons.map(p=>p.map(r=>r.map(([x,y])=>{
    let dx=x!-anchor;while(dx>180)dx-=360;while(dx<-180)dx+=360;return [dx,y!] as Point;
  })));
}
const bounds=(polygons:Multi)=>polygons.flat(2).reduce<[number,number,number,number]>((b,p)=>
  [Math.min(b[0],p[0]),Math.min(b[1],p[1]),Math.max(b[2],p[0]),Math.max(b[3],p[1])],[Infinity,Infinity,-Infinity,-Infinity]);
const boxesOverlap=(a:ReturnType<typeof bounds>,b:ReturnType<typeof bounds>)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1];

/** Validate only the proposed imported containers, against the entire retained
 * graph. Never clip, round, regroup or silently repair a guidebook boundary. */
export function assertImportedBoundaries(records:readonly ClimbingRecord[],focus?:ReadonlySet<string>){
  const all=new Map(records.filter(r=>r.stage!=='ARCHIVED'&&r.stage!=='BUSTED').map(r=>[r.id,r]));
  const containers=[...all.values()].filter(container);
  const ancestor=(parent:string,child:ClimbingRecord)=>{const seen=new Set<string>();let id=child.parentId;
    while(id&&!seen.has(id)){if(id===parent)return true;seen.add(id);id=all.get(id)?.parentId??null;}return false;};
  for(const r of containers){
    if(focus&&!focus.has(r.id)||!r.container)continue;
    if((r.container.boundary.basis==='GUIDEBOOK')!==Boolean(r.spatial.footprint))throw Error('source_boundary_basis_mismatch:'+r.id);
    if(!r.spatial.footprint)continue;
    const anchor=r.spatial.footprint.type==='Polygon'?r.spatial.footprint.coordinates[0]![0]![0]!:
      r.spatial.footprint.coordinates[0]![0]![0]![0]!;
    const a=shape(r,anchor)!;
    if(a.some(p=>p.some(ring=>!simple(ring))))throw Error('source_boundary_not_simple:'+r.id);
    const normalized=polygonClipping.union(a);
    if(normalized.length!==1||area(normalized)<=0||Math.abs(area(a)-area(normalized))>Math.max(1e-16,area(normalized)*1e-10))
      throw Error('source_boundary_not_continuous:'+r.id);
    const box=bounds(normalized);
    for(const other of containers){
      if(other.id===r.id||!other.spatial.footprint)continue;
      const b=shape(other,anchor)!;
      if(other.id===r.parentId){
        if(polygonClipping.difference(normalized,b).length||area(normalized)>=area(polygonClipping.union(b)))
          throw Error('source_boundary_outside_or_equal_parent:'+r.id);
      }else if(other.parentId===r.id){
        if(polygonClipping.difference(b,normalized).length||area(polygonClipping.union(b))>=area(normalized))
          throw Error('source_boundary_outside_or_equal_parent:'+other.id);
      }else if(!ancestor(other.id,r)&&!ancestor(r.id,other)&&boxesOverlap(box,bounds(b))&&polygonClipping.intersection(normalized,b).length)
        throw Error('source_boundary_overlap:'+r.id+':'+other.id);
    }
  }
}
