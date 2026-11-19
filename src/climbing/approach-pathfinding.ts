import {approachSectorArrival,type SectorPolygon} from '../map/approach-clip.js';
import {canonicalJson} from '../map/canonical-json.js';
import {approachLength,approachMetres,joinApproachCoordinates,sameApproachPosition,
  type ApproachCoordinate,type ApproachEdgeStep,type ApproachFollowSection,type ApproachNetworkEdge,type ApproachNetworkShard,type ApproachSection} from './approach-network.js';

/** One snapping algorithm for every author of an approach: the editor's Follow
 * paths flow in Rockdev and the owner's source imports route over the same
 * pinned OSM pedestrian network with the same radius, limits and section rules,
 * so a saved Follow section can always be reproduced from its anchors. */
export class ApproachSnapError extends Error{
  constructor(readonly code:'MISSING_COVERAGE'|'NO_EDGE_WITHIN_RADIUS'|'DISCONNECTED'|'SEARCH_LIMIT',message:string,
    readonly anchorIndex?:number,readonly distanceMetres?:number){super(message);}
}
export type ApproachEdgeProjection={edge:ApproachNetworkEdge;fraction:number;coordinate:ApproachCoordinate;distance:number};
type Projection=ApproachEdgeProjection;
// Edges of a pinned release are immutable; repeated snaps over the same parsed shards share their lengths.
const cumulativeLengths=new WeakMap<ApproachNetworkEdge,number[]>();
function cumulative(edge:ApproachNetworkEdge):number[]{let d=cumulativeLengths.get(edge);if(d)return d;d=[0];
  for(let i=1;i<edge.coordinates.length;i++)d.push(d.at(-1)!+approachMetres(edge.coordinates[i-1]!,edge.coordinates[i]!));cumulativeLengths.set(edge,d);return d;}
function interpolate(a:ApproachCoordinate,b:ApproachCoordinate,t:number):ApproachCoordinate{return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];}
function position(edge:ApproachNetworkEdge,fraction:number):ApproachCoordinate{
  const d=cumulative(edge),target=d.at(-1)!*fraction;
  for(let i=1;i<d.length;i++)if(target<=d[i]!)return interpolate(edge.coordinates[i-1]!,edge.coordinates[i]!,d[i]===d[i-1]?0:(target-d[i-1]!)/(d[i]!-d[i-1]!));
  return edge.coordinates.at(-1)!;
}
export function approachEdgeFragment(edge:ApproachNetworkEdge,from:number,to:number):ApproachCoordinate[]{
  const d=cumulative(edge),length=d.at(-1)!,low=Math.min(from,to),high=Math.max(from,to);
  const points=[position(edge,low),...edge.coordinates.filter((_,i)=>d[i]!>low*length&&d[i]!<high*length),position(edge,high)];
  return from<=to?points:points.reverse();
}
export function nearestApproachEdge(point:ApproachCoordinate,edges:readonly ApproachNetworkEdge[],radius:number):Projection{
  let best:Projection|undefined;
  const scaleX=Math.cos(point[1]*Math.PI/180)*Math.PI/180*6_371_008.8,scaleY=Math.PI/180*6_371_008.8;
  for(const edge of edges){const d=cumulative(edge),total=d.at(-1)!;if(!total)continue;
    for(let i=1;i<edge.coordinates.length;i++){
      const a=edge.coordinates[i-1]!,b=edge.coordinates[i]!;
      const ax=(a[0]-point[0])*scaleX,ay=(a[1]-point[1])*scaleY,dx=(b[0]-a[0])*scaleX,dy=(b[1]-a[1])*scaleY;
      const t=Math.max(0,Math.min(1,(dx*dx+dy*dy)===0?0:-(ax*dx+ay*dy)/(dx*dx+dy*dy)));
      const coordinate=interpolate(a,b,t),distance=approachMetres(point,coordinate),fraction=(d[i-1]!+(d[i]!-d[i-1]!)*t)/total;
      if(!best||distance<best.distance-1e-6||Math.abs(distance-best.distance)<=1e-6&&edge.edgeId<best.edge.edgeId)best={edge,fraction,coordinate,distance};
    }
  }
  if(!best||best.distance>radius)throw new ApproachSnapError('NO_EDGE_WITHIN_RADIUS',`No pedestrian path or road within ${radius} metres. Add a Free section or adjust the radius.`,undefined,best?.distance);
  return best;
}
type Arc={to:string;cost:number;step:ApproachEdgeStep};
class Queue{
  private heap:{node:string;cost:number}[]=[];
  push(item:{node:string;cost:number}){const h=this.heap;h.push(item);let i=h.length-1;
    while(i>0){const p=(i-1)>>1;if(h[p]!.cost<=item.cost)break;h[i]=h[p]!;i=p;}h[i]=item;}
  pop(){const h=this.heap,first=h[0],last=h.pop();if(!first||!h.length)return first;
    let i=0;while(i*2+1<h.length){let c=i*2+1;if(c+1<h.length&&h[c+1]!.cost<h[c]!.cost)c++;
      if(h[c]!.cost>=last!.cost)break;h[i]=h[c]!;i=c;}h[i]=last!;return first;}
}
function shortestToAny(edges:readonly ApproachNetworkEdge[],start:Projection,ends:readonly Projection[],limit:number,maximumMetres=Infinity){
  const graph=new Map<string,Arc[]>();
  const add=(from:string,to:string,cost:number,step:ApproachEdgeStep)=>{const row=graph.get(from)??[];row.push({to,cost,step});graph.set(from,row);};
  const node=(edge:ApproachNetworkEdge,fraction:number)=>fraction<=1e-12?edge.fromNode:fraction>=1-1e-12?edge.toNode:`edge:${edge.edgeId}:${fraction.toPrecision(15)}`;
  const startNode=node(start.edge,start.fraction),targets=new Map(ends.map(end=>[node(end.edge,end.fraction),end])),
    stops=new Map<string,number[]>();
  for(const end of ends)stops.set(end.edge.edgeId,[...stops.get(end.edge.edgeId)??[],end.fraction]);
  for(const edge of edges){const breaks=[0,1];
    if(edge.edgeId===start.edge.edgeId)breaks.push(start.fraction);
    breaks.push(...stops.get(edge.edgeId)??[]);
    const ordered=[...new Set(breaks)].sort((a,b)=>a-b),length=cumulative(edge).at(-1)!;
    for(let i=1;i<ordered.length;i++){const a=ordered[i-1]!,b=ordered[i]!;
      if(edge.direction!=='BACKWARD')add(node(edge,a),node(edge,b),length*(b-a),{edgeId:edge.edgeId,fromFraction:a,toFraction:b});
      if(edge.direction!=='FORWARD')add(node(edge,b),node(edge,a),length*(b-a),{edgeId:edge.edgeId,fromFraction:b,toFraction:a});
    }
  }
  const queue=new Queue(),distance=new Map([[startNode,0]]),previous=new Map<string,{from:string;step:ApproachEdgeStep}>();
  queue.push({node:startNode,cost:0});let visited=0;
  for(let current=queue.pop();current;current=queue.pop()){
    if(current.cost!==distance.get(current.node))continue;
    if(++visited>limit)throw new ApproachSnapError('SEARCH_LIMIT','The connected search is too large. Add another anchor or use a Free section.');
    if(current.cost>maximumMetres)break;
    const target=targets.get(current.node);if(target){const result:ApproachEdgeStep[]=[];for(let id=current.node;id!==startNode;){const p=previous.get(id)!;result.push(p.step);id=p.from;}return {steps:result.reverse(),target};}
    for(const arc of graph.get(current.node)??[]){const cost=current.cost+arc.cost;
      if(cost<(distance.get(arc.to)??Infinity)-1e-7){distance.set(arc.to,cost);previous.set(arc.to,{from:current.node,step:arc.step});queue.push({node:arc.to,cost});}
    }
  }
  throw new ApproachSnapError('DISCONNECTED','These anchors have no connected pedestrian path. Choose another branch or add a Free section.');
}
function shortest(edges:readonly ApproachNetworkEdge[],start:Projection,end:Projection,limit:number):ApproachEdgeStep[]{
  return shortestToAny(edges,start,[end],limit).steps;
}
/** The shortest pedestrian route between two projections over exactly these edges (a guide comparison routes
 * between consecutive Valhalla-matched vertices of a guide line). Throws ApproachSnapError when disconnected. */
export function shortestApproachSteps(edges:readonly ApproachNetworkEdge[],start:ApproachEdgeProjection,end:ApproachEdgeProjection,
  limit=100_000):ApproachEdgeStep[]{
  return shortest(edges,start,end,Math.min(limit,100_000));
}
/** Route to a real edge/outline intersection with one bounded graph search. Original node identities and
 * directions remain authoritative: crossing lines are never invented junctions. */
export function snapApproachToOutline(shards:readonly ApproachNetworkShard[],from:ApproachCoordinate,polygon:SectorPolygon,
  radiusMetres:number,maximumMetres:number,options:SnapLimits&{prepared?:ApproachNetworkPrepared}={}){
  if(!Number.isFinite(maximumMetres)||maximumMetres<=0||maximumMetres>300||!Number.isFinite(radiusMetres)||radiusMetres<1||radiusMetres>100)throw Error('Invalid outline routing distance');
  if(!shards.some(s=>from[0]>=s.bounds[0]&&from[0]<=s.bounds[2]&&from[1]>=s.bounds[1]&&from[1]<=s.bounds[3]))return undefined;
  const {byId,edges}=options.prepared??prepareApproachNetwork(shards,options),start=nearestApproachEdge(from,edges,radiusMetres),ends:Projection[]=[];
  const rings=polygon.type==='Polygon'?polygon.coordinates:polygon.coordinates.flat();
  let inspected=0;const workLimit=Math.min(options.maximumOutlineWork??2_000_000,2_000_000),tick=()=>{if(++inspected>workLimit)throw new ApproachSnapError('SEARCH_LIMIT','Outline routing geometry work exceeds its bound');};
  if(!Number.isSafeInteger(workLimit)||workLimit<1)throw Error('Invalid outline geometry work bound');
  const dy=maximumMetres/111_000,dx=dy/Math.max(.1,Math.cos(from[1]*Math.PI/180));
  for(const edge of edges){const d=cumulative(edge),length=d.at(-1)!;if(!length)continue;
    for(let i=1;i<edge.coordinates.length;i++){tick();const a=edge.coordinates[i-1]!,b=edge.coordinates[i]!;
      if(Math.min(a[0],b[0])>from[0]+dx||Math.max(a[0],b[0])<from[0]-dx||Math.min(a[1],b[1])>from[1]+dy||Math.max(a[1],b[1])<from[1]-dy)continue;
      for(const ring of rings)for(let j=1;j<ring.length;j++){tick();const c=ring[j-1]!,e=ring[j]!,vx=b[0]-a[0],vy=b[1]-a[1],wx=e[0]!-c[0]!,wy=e[1]!-c[1]!,den=vx*wy-vy*wx;
        if(Math.abs(den)<1e-18)continue;
        const t=((c[0]!-a[0])*wy-(c[1]!-a[1])*wx)/den,u=((c[0]!-a[0])*vy-(c[1]!-a[1])*vx)/den;
        if(t<0||t>1||u<0||u>1)continue;
        const coordinate=interpolate(a,b,t);if(approachMetres(from,coordinate)>maximumMetres)continue;
        ends.push({edge,fraction:(d[i-1]!+(d[i]!-d[i-1]!)*t)/length,coordinate,distance:0});
        if(ends.length>4096)throw new ApproachSnapError('SEARCH_LIMIT','Too many outline crossings in this network selection');
      }
    }
  }
  if(!ends.length)return undefined;
  try{
    const {steps}=shortestToAny(edges,start,ends,Math.min(options.maximumVisitedNodes??100_000,100_000),maximumMetres-start.distance),
      connectors=start.distance>1e-6?[{mode:'FREE' as const,coordinates:[from,start.coordinate]}]:[],
      pieces=[...connectors.map(c=>c.coordinates),...steps.map(step=>approachEdgeFragment(byId.get(step.edgeId)!,step.fromFraction,step.toFraction))];
    if(!pieces.length)return undefined;
    const coordinates=joinApproachCoordinates(pieces),arrival=approachSectorArrival(polygon,coordinates);
    if(!arrival||connectors.length&&arrival.edge===0)return undefined;
    const kept=coordinates.slice(0,arrival.edge+1);if(approachMetres(kept.at(-1)!,arrival.coordinate)>1e-6)kept.push(arrival.coordinate);
    const distanceMetres=approachLength(kept);return distanceMetres<=maximumMetres+1e-6?{coordinates:kept,distanceMetres,connectors}:undefined;
  }catch(error){if(error instanceof ApproachSnapError&&error.code==='DISCONNECTED')return undefined;throw error;}
}
export type ApproachNetworkPrepared={byId:Map<string,ApproachNetworkEdge>;edges:ApproachNetworkEdge[]};
type SnapLimits={maximumVisitedNodes?:number;maximumEdges?:number;maximumCoordinates?:number;maximumOutlineWork?:number};
/** Merge and check shards once; several snaps over the same shards can reuse the result. */
export function prepareApproachNetwork(shards:readonly ApproachNetworkShard[],options:SnapLimits={}):ApproachNetworkPrepared{
  const byId=new Map<string,ApproachNetworkEdge>(),nodes=new Map<string,ApproachCoordinate>();
  if(new Set(shards.map(s=>s.releaseId)).size>1)throw Error('Network shards must come from one pinned release');
  let coordinateCount=0;
  for(const shard of shards)for(const edge of shard.edges){const old=byId.get(edge.edgeId);
    coordinateCount+=edge.coordinates.length;
    if(coordinateCount>Math.min(options.maximumCoordinates??1_000_000,1_000_000))
      throw new ApproachSnapError('SEARCH_LIMIT','This network selection is too large. Save or edit a smaller area.');
    if(old&&canonicalJson(old)!==canonicalJson(edge))throw Error('Conflicting network edge across shard seams');
    byId.set(edge.edgeId,edge);
    for(const [id,point] of [[edge.fromNode,edge.coordinates[0]!],[edge.toNode,edge.coordinates.at(-1)!]] as const){
      const previous=nodes.get(id);if(previous&&!sameApproachPosition(previous,point))throw Error('Original OSM node has conflicting coordinates');nodes.set(id,point);
    }
  }
  if(byId.size>Math.min(options.maximumEdges??150_000,150_000))throw new ApproachSnapError('SEARCH_LIMIT','This network selection is too large. Save or edit a smaller area.');
  return {byId,edges:[...byId.values()].sort((a,b)=>a.edgeId<b.edgeId?-1:a.edgeId>b.edgeId?1:0)};
}
export function snapApproach(shards:readonly ApproachNetworkShard[],anchors:readonly ApproachCoordinate[],radiusMetres:number,
  options:SnapLimits&{prepared?:ApproachNetworkPrepared}={}){
  if(radiusMetres<1||radiusMetres>100||!Number.isFinite(radiusMetres)||anchors.length<2||anchors.length>128)throw Error('Invalid snapping radius or anchor count');
  const {byId,edges}=options.prepared??prepareApproachNetwork(shards,options),steps:ApproachEdgeStep[]=[];
  const legs:ApproachEdgeStep[][]=[];
  const connectors:{mode:'FREE';coordinates:ApproachCoordinate[]}[]=[],parts:ApproachCoordinate[][]=[];
  const projected=anchors.map((point,index)=>{
    if(!shards.some(s=>point[0]>=s.bounds[0]&&point[0]<=s.bounds[2]&&point[1]>=s.bounds[1]&&point[1]<=s.bounds[3]))
      throw new ApproachSnapError('MISSING_COVERAGE','Network coverage is missing for this anchor. Save the required area or add a Free section.',index);
    try{return nearestApproachEdge(point,edges,radiusMetres);}catch(error){
      if(error instanceof ApproachSnapError)throw new ApproachSnapError(error.code,error.message,index,error.distanceMetres);
      throw error;
    }
  });
  for(let i=1;i<anchors.length;i++){
    const a=projected[i-1]!,b=projected[i]!,start=anchors[i-1]!,end=anchors[i]!;
    let connected:ApproachEdgeStep[];
    try{connected=shortest(edges,a,b,Math.min(options.maximumVisitedNodes??100_000,100_000));}catch(error){
      if(error instanceof ApproachSnapError)throw new ApproachSnapError(error.code,error.message,i,error.distanceMetres);
      throw error;
    }
    steps.push(...connected);legs.push(connected);
    const before:[ApproachCoordinate,ApproachCoordinate]=[start,a.coordinate],after:[ApproachCoordinate,ApproachCoordinate]=[b.coordinate,end];
    const needsBefore=i===1&&(start[0]!==a.coordinate[0]||start[1]!==a.coordinate[1]);
    const needsAfter=i===anchors.length-1&&(end[0]!==b.coordinate[0]||end[1]!==b.coordinate[1]);
    if(needsBefore)connectors.push({mode:'FREE',coordinates:before});
    if(needsAfter)connectors.push({mode:'FREE',coordinates:after});
    const pieces=[...(needsBefore?[before]:[]),...connected.map(step=>approachEdgeFragment(byId.get(step.edgeId)!,step.fromFraction,step.toFraction)),
      ...(needsAfter?[after]:[])];
    if(!pieces.length)pieces.push([a.coordinate,b.coordinate]);
    // Intermediate anchors choose branches; only endpoints need free connectors.
    parts.push(joinApproachCoordinates(pieces));
  }
  return {steps,legs,coordinates:joinApproachCoordinates(parts),connectors,distanceMetres:approachLength(joinApproachCoordinates(parts))};
}

// ---------------------------------------------------------------------------
// Drawing rules shared by the editor's Follow paths flow and source imports.
// Each point of a drawing (a tap in the editor, a vertex of an imported line)
// either snaps to a mapped path or starts new trail; consecutive snapped points
// are routed over the network as one Follow section, the others are kept as
// drawn in a Free section. The stored section limits apply to both authors.
// ---------------------------------------------------------------------------

/** An automatic point snaps to a mapped path only this close; farther points start new trail. */
export const SNAP_TO_PATH_METRES=8;
/** How far a point may be from any mapped path and still be reported with its distance. */
export const ANCHOR_SEARCH_METRES=100;
/** The stored limits of one approach segment and of one Follow section. */
export const MAXIMUM_FOLLOW_ANCHORS=128,MAXIMUM_APPROACH_SECTIONS=128,MAXIMUM_FOLLOW_COORDINATES=16_384,MAXIMUM_FOLLOW_STEPS=8192,MAXIMUM_FREE_COORDINATES=4096;
export type ApproachAnchorMode='AUTO'|'SNAP'|'NEW';
export type ApproachAnchorKind='SNAP'|'NEW';
export type ApproachNetworkBinding=ApproachFollowSection['network'];

/** The nearest mapped path of each point within the search distance, or nothing. */
export function projectApproachAnchors(anchors:readonly ApproachCoordinate[],edges:readonly ApproachNetworkEdge[]):(Projection|undefined)[]{
  return anchors.map(point=>{try{return nearestApproachEdge(point,edges,ANCHOR_SEARCH_METRES);}
    catch(error){if(error instanceof ApproachSnapError)return undefined;throw error;}});
}
/** Each point either snaps to the nearest mapped path or starts new trail; an explicit choice wins. */
export function classifyApproachAnchors(projections:readonly (Projection|undefined)[],radiusMetres:number,modes?:readonly ApproachAnchorMode[]):ApproachAnchorKind[]{
  return projections.map((projection,i)=>{const mode=modes?.[i]??'AUTO';
    return mode!=='AUTO'?mode:projection&&projection.distance<=Math.min(SNAP_TO_PATH_METRES,radiusMetres)?'SNAP':'NEW';});
}
/** Route consecutive snapped points over the pinned network as one Follow section within the stored section limits. */
export function followApproachAnchors(shards:readonly ApproachNetworkShard[],network:ApproachNetworkBinding,anchors:readonly ApproachCoordinate[],radiusMetres:number,
  options:SnapLimits&{prepared?:ApproachNetworkPrepared}={}):ApproachFollowSection{
  const result=snapApproach(shards,anchors,radiusMetres,options);
  if(result.coordinates.length>MAXIMUM_FOLLOW_COORDINATES||result.steps.length>MAXIMUM_FOLLOW_STEPS)
    throw new ApproachSnapError('SEARCH_LIMIT','Split this path into shorter Follow sections.');
  return {mode:'FOLLOW',network:{releaseId:network.releaseId,manifestSha256:network.manifestSha256},radiusMetres,anchors:anchors.map(([x,y])=>[x,y]),
    steps:result.steps,coordinates:result.coordinates,connectors:result.connectors};
}
export type ApproachRoutingInput={anchors:readonly ApproachCoordinate[];kinds:readonly ApproachAnchorKind[];
  /** Routes one run of consecutive snapped points (2–128 anchors) into sections; `offset` is the run's first anchor index. */
  follow:(anchors:ApproachCoordinate[],offset:number)=>ApproachSection[];
  /** THROW reports the failing point so an editor can move it; FREE keeps that leg as drawn, as an unattended import must. */
  onFailure?:'THROW'|'FREE';
  /** Distance of each point to its mapped path, used to split a run longer than one Follow section where the drawing is closest to the path. */
  distances?:readonly (number|undefined)[]};
const copy=([x,y]:ApproachCoordinate):ApproachCoordinate=>[x,y];
const bare=(section:ApproachSection)=>section.mode==='FREE'&&Object.keys(section).length===2;
/** Consecutive snapped points become Follow sections, the other points straight legs
 * through the drawing. A single snapped point between new-trail points is new trail. */
export function routeApproachAnchors(input:ApproachRoutingInput):ApproachSection[]{
  const {anchors,kinds}=input,n=anchors.length,onFailure=input.onFailure??'THROW';
  if(n<2||kinds.length!==n)throw Error('Routing needs one kind for each of at least two points');
  const sections:ApproachSection[]=[];
  const free=(from:number,to:number)=>{for(let start=from;start<to;){const end=Math.min(to,start+MAXIMUM_FREE_COORDINATES-1);
    sections.push({mode:'FREE',coordinates:anchors.slice(start,end+1).map(copy)});start=end;}};
  const run=(from:number,to:number):void=>{
    if(to-from+1>MAXIMUM_FOLLOW_ANCHORS){
      // The first section reaches as far as it may; it ends where the drawing is closest to the path, in the second half of its reach.
      const reach=from+MAXIMUM_FOLLOW_ANCHORS-1;let split=reach,best=Infinity;
      for(let i=from+(MAXIMUM_FOLLOW_ANCHORS>>1);i<=reach;i++){const d=input.distances?.[i];if(d!==undefined&&d<=best){best=d;split=i;}}
      run(from,split);run(split,to);return;
    }
    try{sections.push(...input.follow(anchors.slice(from,to+1).map(copy),from));}
    catch(error){
      if(!(error instanceof ApproachSnapError))throw error;
      if(onFailure==='THROW'){if(error.anchorIndex!==undefined&&from)throw new ApproachSnapError(error.code,error.message,error.anchorIndex+from,error.distanceMetres);throw error;}
      const at=error.anchorIndex;
      if(at===undefined||at<0||at>to-from){free(from,to);return;}
      // The leg into the failing point stays as drawn; the points before and after it are routed on their own.
      const k=from+Math.max(at,1);
      if(k-1>from)run(from,k-1);
      free(k-1,k);
      if(to>k)run(k,to);
    }
  };
  for(let i=0;i<n-1;){
    if(kinds[i]==='SNAP'&&kinds[i+1]==='SNAP'){let j=i+1;while(j+1<n&&kinds[j+1]==='SNAP')j++;run(i,j);i=j;}
    else{let j=i+1;while(j+1<n&&!(kinds[j]==='SNAP'&&kinds[j+1]==='SNAP'))j++;free(i,j);i=j;}
  }
  // Legs kept as drawn beside each other form one Free section.
  const merged:ApproachSection[]=[];
  for(const section of sections){const previous=merged.at(-1);
    if(previous&&bare(previous)&&bare(section)&&previous.coordinates.length+section.coordinates.length-1<=MAXIMUM_FREE_COORDINATES)
      previous.coordinates=joinApproachCoordinates([previous.coordinates,section.coordinates]);
    else merged.push(section);}
  if(merged.length>MAXIMUM_APPROACH_SECTIONS)throw new ApproachSnapError('SEARCH_LIMIT','Split this path into shorter sections.');
  return merged;
}
/** Route a drawn or imported line over the pinned network: each vertex within
 * the snap distance of a mapped path follows it, the rest stays as drawn. Where
 * the network has no connected way between two snapped vertices that leg stays
 * as drawn. The result starts and ends exactly at the line's ends. */
export function routeApproachLine(shards:readonly ApproachNetworkShard[],network:ApproachNetworkBinding,line:readonly ApproachCoordinate[],radiusMetres:number,
  options:SnapLimits&{prepared?:ApproachNetworkPrepared;snapEndpoints?:{start?:boolean;end?:boolean}}={}):ApproachSection[]{
  const prepared=options.prepared??prepareApproachNetwork(shards,options),projections=projectApproachAnchors(line,prepared.edges),
    anchors=line.map(copy),kinds=classifyApproachAnchors(projections,radiusMetres);
  // Source-only endpoint attachment: keep the source claim, but attach a generated projection directly to the
  // evidenced mapped point. Interior joins and manually authored/editor lines retain their exact endpoints.
  if(options.snapEndpoints?.start&&kinds[0]==='SNAP')anchors[0]=copy(projections[0]!.coordinate);
  if(options.snapEndpoints?.end&&kinds.at(-1)==='SNAP')anchors[anchors.length-1]=copy(projections.at(-1)!.coordinate);
  return routeApproachAnchors({anchors,kinds,distances:projections.map(p=>p?.distance),onFailure:'FREE',
    follow:anchors=>[followApproachAnchors(shards,network,anchors,radiusMetres,{...options,prepared})]});
}
