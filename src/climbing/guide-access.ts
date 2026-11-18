import {z} from 'zod';
import {ApproachSectionSchema} from './approach-network.js';
import {approachLength,traversePath,DEFAULT_APPROACH_SNAP_RADIUS_METRES,
  type ApproachCoordinate as Point,type ApproachSection,type ApproachNetworkEdge} from './approach-network.js';
import {nearestOnLine,sampleLine,cumulativeMetres} from './approach-snap.js';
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

/** Match each source stretch against the physical sections and the pedestrian graph.
 * Independent parallel candidates, a detour, or a disagreeing Valhalla way keep the original. */
export function compareGuideTrace(line:Point[],proof:GuideComparisonEvidence,original:Free,identity:(key:string)=>string):ApproachSection[]{
  if(!original.path||line.length<2||original.path.classification==='ESTIMATED_CONNECTOR')return [original];
  const candidates:Candidate[]=[],edges=new Map<string,ApproachNetworkEdge>();
  for(const shard of proof.network?.shards??[])for(const edge of shard.edges)edges.set(edge.edgeId,edge);
  for(const edge of edges.values())candidates.push({id:edge.edgeId,coordinates:edge.coordinates,edge});
  for(const s of proof.authoredSections){
    if(!s.path||s.path.segmentId===original.path.segmentId||['OFF_PATH','ESTIMATED_CONNECTOR'].includes(s.path.classification)||
      [s.path.attributes.foot,s.path.attributes.access,s.path.attributes.tags?.foot,s.path.attributes.tags?.access].some(a=>a==='private'||a==='no'))continue;
    candidates.push({id:s.path.segmentId,coordinates:s.coordinates,trail:s});
  }
  if(!candidates.length)return [original];
  const box=(points:Point[])=>points.reduce((b,p)=>[Math.min(b[0]!,p[0]),Math.min(b[1]!,p[1]),Math.max(b[2]!,p[0]),Math.max(b[3]!,p[1])],[180,90,-180,-90]);
  const indexed=candidates.map(c=>({c,b:box(c.coordinates)}));
  const runs:{first:number;last:number;match?:Portion}[]=[];
  for(let i=1;i<line.length;i++){
    const span=line.slice(i-1,i+1),bounds=box(span),dy=radius/110000,dx=dy/Math.cos(span[0]![1]*Math.PI/180);
    const near=indexed.filter(({b})=>b[0]!<=bounds[2]!+dx&&b[2]!>=bounds[0]!-dx&&b[1]!<=bounds[3]!+dy&&b[3]!>=bounds[1]!-dy);
    const fits=near.length>128?[]:near.flatMap(({c})=>{const match=portion(span,c);return match?[match]:[];});
    let match=fits.length===1?fits[0]:undefined;
    if(match?.candidate.edge&&(!proof.network||![proof.trace?.points[i-1],proof.trace?.points[i]].every(p=>
      p&&p.wayId===match!.candidate.edge!.wayId&&p.distance<=radius)))match=undefined;
    const last=runs.at(-1);
    if(last&&last.match?.candidate===match?.candidate&&(!match||last.match&&Math.abs(last.match.to-match.from)<1e-8&&
      Math.sign(last.match.to-last.match.from)===Math.sign(match.to-match.from))){
      last.last=i;
      if(match&&last.match){last.match.to=match.to;last.match.coordinates=traversePath(last.match.candidate.coordinates,{fromFraction:last.match.from,toFraction:match.to});}
    }else runs.push({first:i-1,last:i,...(match?{match}:{})});
  }
  if(runs.every(r=>!r.match))return [original];
  const sections:ApproachSection[]=[];
  const free=(coordinates:Point[],key:string,estimated:boolean)=>{
    if(coordinates.length<2||approachLength(coordinates)<.01)return;
    sections.push({...original,coordinates,path:{...original.path!,segmentId:identity(key),revision:1,
      classification:estimated?'ESTIMATED_CONNECTOR':original.path!.classification}});
  };
  let end=line[0]!;
  for(const run of runs){
    const {match,first,last}=run,coordinates=match?.coordinates??line.slice(first,last+1);
    free([end,coordinates[0]!],`join:${first}`,true);
    if(!match)free(coordinates,`source:${first}:${last}`,false);
    else if(match.candidate.trail){
      const trail=match.candidate.trail;
      const lengths=cumulativeMetres(trail.coordinates),total=lengths.at(-1)!;
      const anchor=(f:number)=>{const at=f*total,i=Math.max(1,lengths.findIndex((v,i)=>i>0&&v>=at-1e-7));
        return {start:trail.topology!.nodeIds[i-1]!,end:trail.topology!.nodeIds[i]!,fraction:Math.max(0,Math.min(1,(at-lengths[i-1]!)/(lengths[i]!-lengths[i-1]!)))};};
      const anchors=trail.topology?[anchor(match.from),anchor(match.to)] as const:undefined;
      sections.push({mode:'FREE',path:trail.path!,coordinates,traversal:{fromFraction:match.from,toFraction:match.to,...(anchors?{anchors:[...anchors]}:{})},backing:'ROCKDEV'});
    }else{
      sections.push({mode:'FOLLOW',network:proof.network!.binding,radiusMetres:radius,anchors:[coordinates[0]!,coordinates.at(-1)!],
        coordinates,connectors:[],steps:[{edgeId:match.candidate.id,fromFraction:match.from,toFraction:match.to}]});
    }
    end=coordinates.at(-1)!;
  }
  free([end,line.at(-1)!],'end',true);
  return sections;
}


export const TrailUpdateSchema=z.object({recordId:z.string().uuid(),mutationId:z.string().uuid(),expectedRevision:z.number().int().positive(),
  sections:z.array(ApproachSectionSchema).min(1).max(4096)}).strict();
export const TrailUpdateReceiptSchema=z.object({status:z.enum(['APPLIED','STALE']),revision:z.number().int().nonnegative()}).strict();
