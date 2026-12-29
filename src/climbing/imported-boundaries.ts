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
/** Validate retained source geometry as evidence. Its coordinates need not
 * enclose, distinguish or position canonical containers. Preserve original vertices. */
/** `claims`: the records are single delivered claims, not resolved records. A claim states its outline exactly when its
 * boundary is GUIDEBOOK; a resolved record may show another contributor's outline beside an UNKNOWN block (2.8.7). */
export function assertImportedBoundaries(records:readonly ClimbingRecord[],focus?:ReadonlySet<string>,options:{claims?:boolean}={}){
  const all=new Map(records.filter(r=>r.stage!=='ARCHIVED'&&r.stage!=='BUSTED').map(r=>[r.id,r]));
  const containers=[...all.values()].filter(container);
  for(const r of containers){
    if(focus&&!focus.has(r.id)||!r.container)continue;
    const guidebook=r.container.boundary.basis==='GUIDEBOOK',outline=Boolean(r.spatial.footprint);
    // Reviewed geometry can supersede a historical source drawing or leave a
    // boundary unknown. The immutable contribution still validates as a claim.
    const reviewed=!options.claims&&r.spatial.evidenceIds.includes('rockingest:cartography:v1');
    if(!reviewed&&guidebook&&!outline||options.claims&&!guidebook&&outline)throw Error('source_boundary_basis_mismatch:'+r.id);
    if(!r.spatial.footprint)continue;
    const anchor=r.spatial.footprint.type==='Polygon'?r.spatial.footprint.coordinates[0]![0]![0]!:
      r.spatial.footprint.coordinates[0]![0]![0]![0]!;
    const a=shape(r,anchor)!;
    if(a.some(p=>p.some(ring=>!simple(ring))))throw Error('source_boundary_not_simple:'+r.id);
    const normalized=polygonClipping.union(a);
    if((!reviewed&&normalized.length!==1)||area(normalized)<=0||Math.abs(area(a)-area(normalized))>Math.max(1e-16,area(normalized)*1e-10))
      throw Error('source_boundary_not_continuous:'+r.id);
  }
}
