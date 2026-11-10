import {outlineAround} from '../../../dist/source-place-tree.js';
import {approachMetres,type ApproachCoordinate,type ApproachSection} from '../../../dist/climbing/approach-network.js';
import type {ClimbingRecord} from '../../../dist/climbing/model.js';
import type {Contribution,RecordState} from '../../../dist/climbing/record-state.js';
import {emptySourceFields} from './source-record.js';
import {canonicalHash} from './canonical-hash.js';
import type {ImportApproachRouter} from './approach-network-client.js';
import {authoredParkingRoute} from './authored-parking-route.js';
import {SECTOR_GROUND_MARGIN_METRES} from './import-policy.js';

/** Completing the access a source states but does not place.
 *
 * A guide names the parking and describes the walk, but rarely prints where the
 * parking is or draws the path. The owner finishes what the source states, never
 * what it does not: a parking the source names without coordinates is put on the
 * nearest drivable road to its sector's ground; an approach the source states
 * without a line is walked over the mapped way network from its parking to the
 * sector's border. A sector whose source states no parking or approach gets
 * none. Both results are marked generated so an editor sees what to confirm. */
export const PARKING_ROAD_REACH_METRES=2000;
export const APPROACH_WAY_REACH_METRES=600;
export const PARKING_WAY_REACH_METRES=100;
/** How far an owner-placed parking may be from the real one: somewhere along that road. */
export const OWNER_PLACED_PARKING_METRES=150;
const PHYSICAL=new Set(['BOULDER','LOW_CLIFF']);
type Point=ApproachCoordinate;
type Ring=Point[];
export type Ground={ring:Ring;centroid:Point};
export type QueuedClaim={target:string;claim:Contribution};
export type AccessCompletion={
  segments:{id:string;key:string;contribution:Contribution;aliases:string[]}[];
  approaches:Map<string,{segmentIds:string[]}>;
  parkings:Map<string,{point:Point;highway:string}>;
};

const inRing=(ring:readonly Point[],x:number,y:number)=>{let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i]!,b=ring[j]!;
    if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}
  return inside;};
const cross=(p:Point,q:Point,a:Point,b:Point):Point|undefined=>{
  const d=(q[0]-p[0])*(b[1]-a[1])-(q[1]-p[1])*(b[0]-a[0]);if(Math.abs(d)<1e-18)return undefined;
  const t=((a[0]-p[0])*(b[1]-a[1])-(a[1]-p[1])*(b[0]-a[0]))/d,u=((a[0]-p[0])*(q[1]-p[1])-(a[1]-p[1])*(q[0]-p[0]))/d;
  return t>=0&&t<=1&&u>=0&&u<=1?[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]:undefined;};
/** The nearest point of the ring's edges to a point. */
export function nearestOnRing(ring:readonly Point[],point:Point):Point{
  let best:Point=ring[0]!,bestMetres=Infinity;
  const sx=Math.cos(point[1]*Math.PI/180),cand=(c:Point)=>{const m=approachMetres(point,c);if(m<bestMetres){bestMetres=m;best=c;}};
  for(let i=1;i<ring.length;i++){const a=ring[i-1]!,b=ring[i]!,dx=(b[0]-a[0])*sx,dy=b[1]-a[1],len=dx*dx+dy*dy;
    const t=len?Math.max(0,Math.min(1,(((point[0]-a[0])*sx)*dx+(point[1]-a[1])*dy)/len)):0;
    cand([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
  return best;
}
/** The walk up to where it first enters the ground; a walk that never enters it is finished with a straight leg to the border. */
export function clipWalkToGround(coordinates:readonly Point[],ground:Ground,reachMetres:number):Point[]|undefined{
  if(!coordinates.length)return undefined;
  if(inRing(ground.ring,coordinates[0]![0],coordinates[0]![1]))return undefined;
  for(let i=1;i<coordinates.length;i++){const p=coordinates[i-1]!,q=coordinates[i]!;
    if(!inRing(ground.ring,q[0],q[1]))continue;
    let entry:Point|undefined,entryMetres=Infinity;
    for(let j=1;j<ground.ring.length;j++){const hit=cross(p,q,ground.ring[j-1]!,ground.ring[j]!);
      if(hit){const m=approachMetres(p,hit);if(m<entryMetres){entryMetres=m;entry=hit;}}}
    return [...coordinates.slice(0,i),entry??q];
  }
  const end=coordinates.at(-1)!,border=nearestOnRing(ground.ring,end);
  if(approachMetres(end,border)>reachMetres)return undefined;
  return [...coordinates,border];
}
/** Where a sector's fixed boulders are: those with a precise or approximate position, never a sketch's arrangement. */
export function sectorGrounds(records:readonly ClimbingRecord[]):Map<string,Ground>{
  const points=new Map<string,Point[]>();
  for(const record of records)if(PHYSICAL.has(record.kind)&&record.stage!=='ARCHIVED'&&record.parentId&&record.spatial.point&&
    (record.spatial.precision==='PRECISE'||record.spatial.precision==='APPROXIMATE'))
    points.set(record.parentId,[...(points.get(record.parentId)??[]),record.spatial.point.coordinates as Point]);
  const grounds=new Map<string,Ground>();
  for(const [sector,list] of points){const outline=outlineAround(list,SECTOR_GROUND_MARGIN_METRES);if(!outline)continue;
    grounds.set(sector,{ring:outline.coordinates[0] as Ring,centroid:[list.reduce((s,p)=>s+p[0],0)/list.length,list.reduce((s,p)=>s+p[1],0)/list.length]});}
  return grounds;
}
const imported=(state:RecordState|undefined)=>Boolean(state&&!state.createdByHuman&&state.record.stage!=='ARCHIVED'&&state.contributions.some(c=>!c.withdrawn));

/** The anchors whose network shards a projection must hold to complete access: the ground of each sector
 * whose stated parking is unplaced or whose stated approach has no path, and that parking. */
export function accessCompletionAnchors(states:ReadonlyMap<string,RecordState>):ApproachCoordinate[][]{
  const grounds=sectorGrounds([...states.values()].map(s=>s.record)),lines:ApproachCoordinate[][]=[];
  for(const state of states.values()){const record=state.record;
    if(!imported(state)||record.stage==='ARCHIVED')continue;
    if(record.kind==='PARKING'&&!record.spatial.point){const ground=record.sectorIds.map(id=>grounds.get(id)).find(Boolean);if(ground)lines.push([ground.centroid,ground.centroid]);}
    if(record.kind==='APPROACH'&&record.segmentIds.length&&record.parkingId){
      const parking=states.get(record.parkingId)?.record.spatial.point?.coordinates as Point|undefined;
      const start=states.get(record.segmentIds[0]!)?.record.line?.coordinates[0];
      if(parking&&start)lines.push([parking,start]);
    }
    if(record.kind==='APPROACH'&&!record.segmentIds.length&&record.sectorId){const ground=grounds.get(record.sectorId);if(!ground)continue;
      const parking=record.parkingId?states.get(record.parkingId)?.record.spatial.point?.coordinates as Point|undefined:undefined;
      lines.push([parking??ground.centroid,ground.centroid]);}
  }
  return lines;
}

/** Decide placements and walks for the queued access claims of this projection. The result is deterministic for a
 * network release: the same claims and positions give the same segments, so replays do not churn. */
export function completeSourceAccess(input:{claims:readonly QueuedClaim[];preview:ReadonlyMap<string,RecordState>;network:ImportApproachRouter;
  resolve:(target:string)=>string;identity:(key:string)=>string}):AccessCompletion{
  const result:AccessCompletion={segments:[],approaches:new Map(),parkings:new Map()};
  const grounds=sectorGrounds([...input.preview.values()].map(s=>s.record));
  const byTarget=new Map<string,QueuedClaim[]>();
  for(const queued of input.claims){const id=input.resolve(queued.target);byTarget.set(id,[...(byTarget.get(id)??[]),queued]);}
  const active=(id:string,kind:ClimbingRecord['kind'])=>(byTarget.get(id)??[]).filter(q=>!q.claim.withdrawn&&q.claim.fields.kind===kind);
  const ids=[...byTarget.keys()].sort();
  // Parkings a source names without coordinates: on the nearest drivable road to the sector they serve.
  for(const id of ids)for(const {claim} of active(id,'PARKING')){
    if(claim.fields.spatial.point)continue;
    const ground=[...claim.fields.sectorIds].sort().map(sector=>grounds.get(sector)).find(Boolean);if(!ground)continue;
    const road=input.network.nearest(ground.centroid,PARKING_ROAD_REACH_METRES,true);if(!road)continue;
    // A road through the boulders is not where people park: no parking is placed inside a sector's ground.
    if(inRing(ground.ring,road.coordinate[0],road.coordinate[1]))continue;
    result.parkings.set(id,{point:road.coordinate,highway:road.highway});break;
  }
  // Approaches a source states without a line: walked over the mapped ways from the parking to the sector's border.
  for(const id of ids)for(const {claim} of active(id,'APPROACH')){
    if(claim.fields.segmentIds.length||!claim.fields.sectorId||!claim.fields.parkingId)continue;
    const ground=grounds.get(claim.fields.sectorId);if(!ground)continue;
    const parkingId=input.resolve(claim.fields.parkingId);
    const from=result.parkings.get(parkingId)?.point??(active(parkingId,'PARKING')[0]?.claim.fields.spatial.point?.coordinates as Point|undefined)
      ??(input.preview.get(parkingId)?.record.spatial.point?.coordinates as Point|undefined);
    if(!from||inRing(ground.ring,from[0],from[1]))continue;
    const way=input.network.nearest(ground.centroid,APPROACH_WAY_REACH_METRES,false);if(!way)continue;
    const walk=input.network.connect(from,way.coordinate,PARKING_WAY_REACH_METRES);if(!walk)continue;
    const line=clipWalkToGround(walk.coordinates,ground,APPROACH_WAY_REACH_METRES);if(!line||line.length<2||line.length>65_536)continue;
    const key='source_access:'+canonicalHash([claim.key,'owner-route']),segmentId=input.identity(key);
    const fields={...emptySourceFields('PATH_SEGMENT',claim.fields.name),generated:true,visibility:claim.fields.visibility,stage:'DEVELOPMENT_ADVANCED' as const,
      sources:claim.fields.sources,parentId:claim.fields.parentId,line:{type:'LineString' as const,coordinates:line.map(([x,y])=>[x,y] as Point)}};
    result.segments.push({id:segmentId,key,contribution:{key,revision:claim.revision,withdrawn:false,fields,claimIds:claim.claimIds},aliases:[key]});
    result.approaches.set(id,{segmentIds:[segmentId]});break;
  }
  return result;
}

/** Where an imported approach does not start at its parking pin, prefer existing authored or OSM trails.
 * Without a supported route, the gap is drawn
 * as the editor's parking connection: one Free section classified OFF_PATH, the
 * same shape Rockdev makes when an editor attaches a parking to a drawn path, so
 * it renders as "Parking connection · internal route not mapped" and is never
 * taken for a walked trail. The source states the parking and the walk; it does
 * not state how the two meet. */
export const PARKING_CONNECTION_SOURCE='parking-attachment';
export const PARKING_CONNECTION_NAME='Parking connection';
export const PARKING_CONNECTION_NOTES='Diagrammatic parking connection; the internal walking route is not mapped.';
/** Closer than this the approach already starts at the parking. */
export const PARKING_CONNECTION_MIN_METRES=1;
const startOf=(record:ClimbingRecord|undefined):Point|undefined=>{
  if(!record||record.kind!=='PATH_SEGMENT')return undefined;
  return (record.pathSections?.[0]?.coordinates[0]??record.line?.coordinates[0]) as Point|undefined;
};
export const isParkingConnection=(record:ClimbingRecord|undefined)=>Boolean(record?.pathSections?.length===1&&
  record.pathSections[0]!.mode==='FREE'&&record.pathSections[0]!.path?.classification==='OFF_PATH'&&
  record.pathSections[0]!.path.sources.some(source=>source.sourceId===PARKING_CONNECTION_SOURCE));
export function connectParkings(input:{claims:readonly QueuedClaim[];preview:ReadonlyMap<string,RecordState>;
  resolve:(target:string)=>string;identity:(key:string)=>string;recordedAt:(claimIds:readonly string[])=>string;network?:ImportApproachRouter}):AccessCompletion{
  const result:AccessCompletion={segments:[],approaches:new Map(),parkings:new Map()};
  for(const {target,claim} of input.claims){
    const fields=claim.fields;
    if(claim.withdrawn||fields.kind!=='APPROACH'||!fields.segmentIds.length||!fields.parkingId)continue;
    const id=input.resolve(target);if(result.approaches.has(id))continue;
    const first=input.preview.get(input.resolve(fields.segmentIds[0]!))?.record;
    const key='source_access:'+canonicalHash([claim.key,'parking-connection']),segmentId=input.identity(key);
    if(first?.id===segmentId||isParkingConnection(first))continue;
    const parking=input.preview.get(input.resolve(fields.parkingId))?.record.spatial.point?.coordinates as Point|undefined,start=startOf(first);
    if(!parking||!start||approachMetres(parking,start)<PARKING_CONNECTION_MIN_METRES)continue;
    const maximumMetres=300;
    const authored=authoredParkingRoute(input.preview,parking,start,fields.visibility,PARKING_WAY_REACH_METRES,maximumMetres),
      mapped=authored??input.network?.connect(parking,start,PARKING_WAY_REACH_METRES),
      route=mapped&&mapped.distanceMetres<=maximumMetres?mapped:undefined;
    const coordinates:Point[]=route?.coordinates??[[parking[0],parking[1]],[start[0],start[1]]];
    const metadata={schemaVersion:1 as const,segmentId,revision:1,classification:'OFF_PATH' as const,
      sources:[{sourceId:PARKING_CONNECTION_SOURCE,edition:'original',kind:'UNKNOWN' as const,permission:'UNKNOWN' as const,recordedAt:input.recordedAt(claim.claimIds)}],
      evidence:{method:'UNKNOWN' as const,notes:PARKING_CONNECTION_NOTES,photoIds:[]},attributes:{},derivedFrom:[]};
    // Authored route boundaries are the only new Free legs. Mapped sections and Follow connectors retain
    // their original provenance; the presentation helper marks the latter without turning the entire route dashed.
    const pathSections:ApproachSection[]=route?.sections?.map(section=>section.mode==='FREE'&&!section.backing&&!section.path?
      {...section,path:metadata}:section)??[{mode:'FREE',coordinates,path:metadata}];
    const segment={...emptySourceFields('PATH_SEGMENT',PARKING_CONNECTION_NAME),generated:true,visibility:fields.visibility,stage:'DEVELOPMENT_ADVANCED' as const,
      description:route?'Parking connection over existing mapped paths.':PARKING_CONNECTION_NOTES,
      sources:fields.sources,parentId:fields.parentId,line:{type:'LineString' as const,coordinates},pathSections};
    result.segments.push({id:segmentId,key,contribution:{key,revision:claim.revision,withdrawn:false,fields:segment,claimIds:claim.claimIds},aliases:[key]});
    result.approaches.set(id,{segmentIds:[segmentId,...fields.segmentIds]});
  }
  return result;
}
