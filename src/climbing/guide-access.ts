import {z} from 'zod';
import {ApproachSectionSchema} from './approach-network.js';
import {approachLength,traversePath,joinApproachCoordinates,DEFAULT_APPROACH_SNAP_RADIUS_METRES,
  type ApproachCoordinate as Point,type ApproachSection,type ApproachNetworkEdge,type ApproachEdgeStep} from './approach-network.js';
import {nearestOnLine,sampleLine,cumulativeMetres} from './approach-snap.js';
import {approachEdgeFragment,nearestApproachEdge,shortestApproachSteps,ApproachSnapError,type ApproachEdgeProjection} from './approach-pathfinding.js';
import type {ApproachEvidence} from './approach-evidence.js';
/** What one guide comparison reads: a v1 proof, or guideComparisonEvidence(v2 proof). */
export type GuideComparisonEvidence=Pick<ApproachEvidence,'network'|'authoredSections'>&
  {trace?:{points:NonNullable<ApproachEvidence['trace']>['points']}|null|undefined};
import {nearestOnOutline} from './approach-terminal.js';
import {pointReachesSector,type SectorPolygon} from '../map/approach-clip.js';
import type {PathSectionMetadata} from './path-evidence.js';

type Free=Extract<ApproachSection,{mode:'FREE'}>;
export type GuideSectionBasis={sourceId:string;edition:string;recordedAt:string;evidenceId:string};
export function estimatedEntry(start:Point,outline:SectorPolygon){
  if(pointReachesSector(outline,start))return;
  const entry=nearestOnOutline(outline,start);
  return entry&&entry.distance>.01?[start,entry.coordinate]:undefined;
}
export function guideSection(coordinates:Point[],segmentId:string,basis:GuideSectionBasis,estimated=false):Free{
  return {mode:'FREE',coordinates,backing:'ROCKDEV',path:{schemaVersion:1,segmentId,revision:1,
    classification:estimated?'ESTIMATED_CONNECTOR':'UNVERIFIED',
    sources:[{sourceId:basis.sourceId,edition:basis.edition,kind:'GUIDEBOOK',permission:'UNKNOWN',recordedAt:basis.recordedAt}],
    evidence:{method:'UNKNOWN',notes:basis.evidenceId,photoIds:[]},attributes:{},derivedFrom:[]}};
}
export function isGuideSection(section:ApproachSection):section is Free&{path:PathSectionMetadata}{
  return section.mode==='FREE'&&Boolean(section.path?.sources.some(s=>s.kind==='GUIDEBOOK'));
}
/** User 2026-11-21: "clear out all invented trails from imports". A section drawn from a guidebook (any GUIDEBOOK source) is
 * the guide's drawing, never trail evidence: no walk may follow it as a path, whoever materialized it as a trail (Rockdev
 * made trails from delivered imports: every one of the 103 authored sections in the owner's recent proofs was one). */
export function isTrailEvidence(section:ApproachSection&{origin?:'IMPORTER'|'PERSON'|undefined}):boolean{
  // 2.11.0: Rockdev's origin marker decides when present (only a person's section is evidence); without it (older Rockdev,
  // retained proofs) a guide-drawn section never is.
  return section.origin?section.origin==='PERSON':!isGuideSection(section);
}

const radius=DEFAULT_APPROACH_SNAP_RADIUS_METRES;
type Candidate={id:string;coordinates:Point[];trail?:Free;edge?:ApproachNetworkEdge};
type Portion={candidate:Candidate;from:number;to:number;coordinates:Point[]};
function closeThroughout(a:Point[],b:Point[]){
  const lengths=cumulativeMetres(b);
  if(approachLength(a)>20000||a.length*b.length>250000)return false;
  let last=0;
  for(const {coordinate} of sampleLine(a,5)){
    const projection=nearestOnLine(coordinate,b,lengths);
    if(!projection||projection.distance>radius||projection.fraction+0.001<last)return false;
    last=projection.fraction;
  }
  return true;
}
function portion(line:Point[],candidate:Candidate):Portion|undefined{
  const lengths=cumulativeMetres(candidate.coordinates),start=nearestOnLine(line[0]!,candidate.coordinates,lengths),
    end=nearestOnLine(line.at(-1)!,candidate.coordinates,lengths);
  if(!start||!end||Math.max(start.distance,end.distance)>radius||Math.abs(start.fraction-end.fraction)<1e-8)return;
  const direction=candidate.edge?.direction;
  if(direction==='FORWARD'&&start.fraction>end.fraction||direction==='BACKWARD'&&start.fraction<end.fraction)return;
  const coordinates=traversePath(candidate.coordinates,{fromFraction:start.fraction,toFraction:end.fraction});
  if(closeThroughout(line,coordinates)&&closeThroughout(coordinates,line))
    return {candidate,coordinates,from:start.fraction,to:end.fraction};
}

/** Rule v4 (user 2026-11-19, the Arribas Direitas case): an approach is Valhalla's path. The guide's own drawing
 * survives only a MASSIVE discrepancy, never a hand-drawing offset. A guide vertex anchors to the way Valhalla
 * matched within this distance or, when Valhalla left it unmatched, to the nearest pinned path within it. */
export const GUIDE_MATCH_METRES=60;
/** A massive discrepancy: the routed path and the guide's drawing between two anchors leave this corridor. */
export const GUIDE_CORRIDOR_METRES=100;
/** ...or the routed path is a detour: longer than this factor of the drawing, plus this slack. */
export const GUIDE_DETOUR_FACTOR=2.5,GUIDE_DETOUR_SLACK_METRES=100;
/** Unanchored vertices between two anchors are bridged by the route over at most this much drawing. */
export const GUIDE_BRIDGE_VERTICES=Number.POSITIVE_INFINITY,GUIDE_BRIDGE_METRES=2000;
const RUN_ANCHORS=128,RUN_STEPS=8000,RUN_COORDINATES=16_000;

type Box=[number,number,number,number];
const box=(points:readonly Point[]):Box=>points.reduce<Box>((b,p)=>[Math.min(b[0],p[0]),Math.min(b[1],p[1]),Math.max(b[2],p[0]),Math.max(b[3],p[1])],[180,90,-180,-90]);
const grow=(b:Box,metres:number):Box=>{const dy=metres/110000,dx=dy/Math.max(.08,Math.cos((b[1]+b[3])/2*Math.PI/180));
  return [b[0]-dx,b[1]-dy,b[2]+dx,b[3]+dy];};
const meets=(a:Box,b:Box)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
/** Every point of a stays within limit of b, and a never runs back along b by more than limit. */
function alongWithin(a:readonly Point[],b:readonly Point[],limit:number){
  const lengths=cumulativeMetres(b),total=lengths.at(-1)!;
  if(!total||approachLength(a)>20000)return false;
  let furthest=0;
  for(const {coordinate} of sampleLine(a,5)){
    const projection=nearestOnLine(coordinate,b,lengths);
    if(!projection||projection.distance>limit)return false;
    const at=projection.fraction*total;
    if(at+limit<furthest)return false;
    furthest=Math.max(furthest,at);
  }
  return true;
}
type Leg={first:number;last:number;steps:ApproachEdgeStep[];coordinates:Point[];from:ApproachEdgeProjection;to:ApproachEdgeProjection};
type Run={first:number;last:number;legs:Leg[];steps:number;coordinates:number};
/** Each vertex Valhalla matched, projected onto the pinned edges of the way it chose, and the routed legs between
 * consecutive matched vertices that follow the guide's own drawing without a detour. */
/** 2.11.0 (rules 7): why a stretch the guide drew between two network pieces stays its drawing. */
export type GuideGapReason='NO_NETWORK_LINK'|'DETOUR_TOO_LONG'|'OFF_NETWORK';
export type GuideGap={first:number;last:number;reason:GuideGapReason};
type Bridge=(from:ApproachEdgeProjection,to:ApproachEdgeProjection,guide:Point[])=>Leg|GuideGapReason;
function networkLegs(line:Point[],proof:GuideComparisonEvidence):{legs:Leg[];bridge?:Bridge}{
  const points=proof.trace?.points;
  if(!proof.network||!points||points.length!==line.length)return {legs:[]};
  const byId=new Map<string,ApproachNetworkEdge>();
  for(const shard of proof.network.shards??[])for(const edge of shard.edges)if(!byId.has(edge.edgeId))byId.set(edge.edgeId,edge);
  const edges=[...byId.values()].sort((a,b)=>a.edgeId<b.edgeId?-1:a.edgeId>b.edgeId?1:0);
  const boxes=new Map(edges.map(e=>[e.edgeId,box(e.coordinates)] as const)),byWay=new Map<string,ApproachNetworkEdge[]>();
  for(const edge of edges)byWay.set(edge.wayId,[...byWay.get(edge.wayId)??[],edge]);
  const project=(point:Point,candidates:readonly ApproachNetworkEdge[])=>{
    if(!candidates.length)return undefined;
    try{return nearestApproachEdge(point,candidates,GUIDE_MATCH_METRES);}catch(error){if(error instanceof ApproachSnapError)return undefined;throw error;}
  };
  const projections=line.map((point,k)=>{
    const match=points[k],ways=match&&match.distance<=GUIDE_MATCH_METRES?byWay.get(match.wayId):undefined;
    // Valhalla's own choice first; where it left the vertex unmatched (or chose a way outside the pinned selection),
    // the nearest pinned path within the same distance. Only a vertex with no path near it keeps the drawing.
    const area=grow(box([point]),GUIDE_MATCH_METRES);
    return (ways&&project(point,ways))??project(point,edges.filter(e=>meets(boxes.get(e.edgeId)!,area)));
  });
  // A network leg between two projections that follows the guide's drawing without a detour, or why there is none.
  const leg=(from:ApproachEdgeProjection,to:ApproachEdgeProjection,guide:Point[]):Omit<Leg,'first'|'last'>|GuideGapReason=>{
    const area=grow(box(guide),GUIDE_CORRIDOR_METRES);
    let steps:ApproachEdgeStep[];
    try{steps=shortestApproachSteps(edges.filter(e=>meets(boxes.get(e.edgeId)!,area)),from,to,20_000);}
    catch(error){if(error instanceof ApproachSnapError)return 'NO_NETWORK_LINK';throw error;}
    // No steps: both vertices meet the network at the same point, i.e. the guide leaves the paths there.
    if(!steps.length)return 'OFF_NETWORK';
    const coordinates=joinApproachCoordinates(steps.map(s=>approachEdgeFragment(byId.get(s.edgeId)!,s.fromFraction,s.toFraction)));
    if(coordinates.length<2||approachLength(coordinates)>GUIDE_DETOUR_FACTOR*approachLength(guide)+GUIDE_DETOUR_SLACK_METRES||
      !alongWithin(guide,coordinates,GUIDE_CORRIDOR_METRES)||!alongWithin(coordinates,guide,GUIDE_CORRIDOR_METRES))return 'DETOUR_TOO_LONG';
    return {steps,coordinates,from,to};
  };
  const route=(first:number,last:number):Leg|undefined=>{
    const found=leg(projections[first]!,projections[last]!,line.slice(first,last+1));
    return typeof found==='string'?undefined:{first,last,...found};
  };
  const legs:Leg[]=[],matched=projections.flatMap((p,k)=>p?[k]:[]);
  for(let i=1;i<matched.length;i++){
    const first=matched[i-1]!,last=matched[i]!,skipped=last-first-1;
    if(skipped>GUIDE_BRIDGE_VERTICES||skipped>0&&approachLength(line.slice(first,last+1))>GUIDE_BRIDGE_METRES)continue;
    const found=route(first,last);
    if(found)legs.push(found);
  }
  return {legs,bridge:(from,to,guide)=>{const found=leg(from,to,guide);return typeof found==='string'?found:{first:-1,last:-1,...found};}};
}
/** Consecutive legs sharing a vertex form one Follow section, within the stored section limits. */
function networkRuns(legs:readonly Leg[]):Run[]{
  const runs:Run[]=[];
  for(const leg of legs){
    const run=runs.at(-1);
    if(run&&run.last===leg.first&&run.legs.length<RUN_ANCHORS-1&&run.steps+leg.steps.length<=RUN_STEPS&&
      run.coordinates+leg.coordinates.length<=RUN_COORDINATES){
      run.legs.push(leg);run.last=leg.last;run.steps+=leg.steps.length;run.coordinates+=leg.coordinates.length;
    }else runs.push({first:leg.first,last:leg.last,legs:[leg],steps:leg.steps.length,coordinates:leg.coordinates.length});
  }
  return runs;
}
function mergeSteps(steps:readonly ApproachEdgeStep[]){
  const merged:ApproachEdgeStep[]=[];
  for(const step of steps){
    const previous=merged.at(-1);
    if(previous&&previous.edgeId===step.edgeId&&Math.abs(previous.toFraction-step.fromFraction)<1e-12&&
      Math.sign(previous.toFraction-previous.fromFraction)===Math.sign(step.toFraction-step.fromFraction))previous.toFraction=step.toFraction;
    else merged.push({...step});
  }
  return merged;
}

/** Match a source stretch against the pedestrian graph and the physical sections.
 * Where Valhalla's map matching puts consecutive vertices on mapped paths, and the network route between them
 * follows the guide's drawing without a detour, the stretch IS that mapped path: one Follow section over the
 * pinned edges. Spans no route follows may follow a unique authored trail; the rest keep the guide's drawing,
 * meeting the followed paths where they end. Nothing matched keeps the original. */
export function compareGuideTrace(line:Point[],proof:GuideComparisonEvidence,original:Free,identity:(key:string)=>string):ApproachSection[]{
  return compareGuideTraceWithGaps(line,proof,original,identity,{bridges:false}).sections;
}
/** Rules 7 (2.11.0; user 2026-11-21, "the roads are also foot navigable"): as compareGuideTrace, and a stretch the guide drew
 * between two network pieces gets one more network leg, from the previous piece's end to the next piece's start, under
 * the same acceptance; it stays the guide's drawing only when none qualifies. `gaps` names every stretch that stays drawn,
 * with why (vertex indices into `line`, the compared chunk). The producer writes them on its TRACE comparison; the owner
 * reproduces them exactly. Rules 6 and earlier keep compareGuideTrace's answer. */
export function compareGuideTraceWithGaps(line:Point[],proof:GuideComparisonEvidence,original:Free,identity:(key:string)=>string,
  options:{bridges:boolean}={bridges:true}):{sections:ApproachSection[];gaps:GuideGap[]}{
  const gaps:GuideGap[]=[],whole=():{sections:ApproachSection[];gaps:GuideGap[]}=>
    ({sections:[original],gaps:options.bridges&&line.length>=2?[{first:0,last:line.length-1,reason:'OFF_NETWORK'}]:[]});
  if(!original.path||line.length<2||original.path.classification==='ESTIMATED_CONNECTOR')return {sections:[original],gaps:[]};
  const network=networkLegs(line,proof),runs=networkRuns(network.legs),trails:Candidate[]=[];
  for(const s of proof.authoredSections){
    if(!s.path||!isTrailEvidence(s)||s.path.segmentId===original.path.segmentId||['OFF_PATH','ESTIMATED_CONNECTOR'].includes(s.path.classification)||
      [s.path.attributes.foot,s.path.attributes.access,s.path.attributes.tags?.foot,s.path.attributes.tags?.access].some(a=>a==='private'||a==='no'))continue;
    trails.push({id:s.path.segmentId,coordinates:s.coordinates,trail:s});
  }
  const indexed=trails.map(c=>({c,b:box(c.coordinates)}));
  const pieces:{first:number;last:number;run?:Run;match?:Portion}[]=[];
  for(let i=1,r=0;i<line.length;i++){
    const run=runs[r];
    if(run&&i===run.first+1){pieces.push({first:run.first,last:run.last,run});i=run.last;r++;continue;}
    const span=line.slice(i-1,i+1),area=grow(box(span),radius);
    const near=indexed.filter(({b})=>meets(b,area));
    const fits=near.length>128?[]:near.flatMap(({c})=>{const match=portion(span,c);return match?[match]:[];});
    const match=fits.length===1?fits[0]:undefined,last=pieces.at(-1);
    if(last&&!last.run&&last.match?.candidate===match?.candidate&&(!match||last.match&&Math.abs(last.match.to-match.from)<1e-8&&
      Math.sign(last.match.to-last.match.from)===Math.sign(match.to-match.from))){
      last.last=i;
      if(match&&last.match){last.match.to=match.to;last.match.coordinates=traversePath(last.match.candidate.coordinates,{fromFraction:last.match.from,toFraction:match.to});}
    }else pieces.push({first:i-1,last:i,...(match?{match}:{})});
  }
  if(!runs.length&&pieces.every(p=>!p.match))return whole();
  const sections:ApproachSection[]=[];
  const free=(coordinates:Point[],key:string,estimated:boolean)=>{
    if(coordinates.length<2||approachLength(coordinates)<.01)return;
    sections.push({...original,coordinates,path:{...original.path!,segmentId:identity(key),revision:1,
      classification:estimated?'ESTIMATED_CONNECTOR':original.path!.classification}});
  };
  let end=line[0]!;
  pieces.forEach((piece,index)=>{
    const {run,match,first,last}=piece,next=pieces[index+1];
    if(run){
      const coordinates=joinApproachCoordinates(run.legs.map(l=>l.coordinates));
      free([end,coordinates[0]!],`join:${first}`,true);
      sections.push({mode:'FOLLOW',network:proof.network!.binding,radiusMetres:GUIDE_MATCH_METRES,
        anchors:[run.legs[0]!.from.coordinate,...run.legs.map(l=>l.to.coordinate)],coordinates,connectors:[],
        steps:mergeSteps(run.legs.flatMap(l=>l.steps))});
      end=coordinates.at(-1)!;
    }else if(match?.candidate.trail){
      const trail=match.candidate.trail,coordinates=match.coordinates;
      const lengths=cumulativeMetres(trail.coordinates),total=lengths.at(-1)!;
      const anchor=(f:number)=>{const at=f*total,i=Math.max(1,lengths.findIndex((v,i)=>i>0&&v>=at-1e-7));
        return {start:trail.topology!.nodeIds[i-1]!,end:trail.topology!.nodeIds[i]!,fraction:Math.max(0,Math.min(1,(at-lengths[i-1]!)/(lengths[i]!-lengths[i-1]!)))};};
      const anchors=trail.topology?[anchor(match.from),anchor(match.to)] as const:undefined;
      free([end,coordinates[0]!],`join:${first}`,true);
      sections.push({mode:'FREE',path:trail.path!,coordinates,traversal:{fromFraction:match.from,toFraction:match.to,...(anchors?{anchors:[...anchors]}:{})},backing:'ROCKDEV'});
      end=coordinates.at(-1)!;
    }else{
      // The guide's own drawing, meeting the followed paths exactly where they end: no dashed join between them.
      const coordinates=line.slice(first,last+1),before=pieces[index-1]?.run,after=next?.run;
      if(before)coordinates[0]=end;
      if(after)coordinates[coordinates.length-1]=after.legs[0]!.from.coordinate;
      if(options.bridges){
        // Rules 7: both ends on the network, so the network decides first.
        const bridged=before&&after&&network.bridge?network.bridge(before.legs.at(-1)!.to,after.legs[0]!.from,coordinates):'OFF_NETWORK';
        if(typeof bridged!=='string'){
          free([end,bridged.coordinates[0]!],`join:${first}`,true);
          sections.push({mode:'FOLLOW',network:proof.network!.binding,radiusMetres:GUIDE_MATCH_METRES,anchors:[bridged.from.coordinate,bridged.to.coordinate],
            coordinates:bridged.coordinates,connectors:[],steps:mergeSteps(bridged.steps)});
          end=bridged.coordinates.at(-1)!;return;
        }
        gaps.push({first,last,reason:bridged});
      }
      free([end,coordinates[0]!],`join:${first}`,true);
      free(coordinates,`source:${first}:${last}`,false);
      end=coordinates.at(-1)!;
    }
  });
  free([end,line.at(-1)!],'end',true);
  return {sections,gaps};
}


export const TrailUpdateSchema=z.object({recordId:z.string().uuid(),mutationId:z.string().uuid(),expectedRevision:z.number().int().positive(),
  sections:z.array(ApproachSectionSchema).min(1).max(4096)}).strict();
export const TrailUpdateReceiptSchema=z.object({status:z.enum(['APPLIED','STALE']),revision:z.number().int().nonnegative()}).strict();
