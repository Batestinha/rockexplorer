import {z} from 'zod';
import {approachSectorArrival,lineMetres,pointReachesSector,type ApproachPoint,type SectorPolygon} from '../map/approach-clip.js';

/** Where a complete approach ends, as the owner stores it.
 *
 * Every approach starts on its parking and ends exactly on its owning sector's published outline. Authored segments
 * are never cut or rewritten: a walk that enters the sector is cut at its first crossing (`cut`), and a walk that
 * stops short is finished by one generated path segment (`extensionId`, the approach's last segment) routed over a
 * Rockdev trail, the mapped way network, or a short straight step. A gap no rule can bridge is left as authored and
 * reported (`UNREACHED`). The owner recomputes this whenever the outline, the approach or its segments change. */
export const APPROACH_TERMINAL_FREE_METRES=40;
export const APPROACH_TERMINAL_ROUTE_METRES=300;
export const APPROACH_TERMINAL_ROUTE_RATIO=3;
export const APPROACH_TERMINAL_TRAIL_SNAP_METRES=10;
export const APPROACH_TERMINAL_GENERATOR='owner-terminal-v1';

const Coordinate=z.tuple([z.number().finite().min(-180).max(180),z.number().finite().min(-90).max(90)]);
export const ApproachTerminalSchema=z.object({
  outcome:z.enum(['ON_BORDER','CROSSED','EXTENDED','UNREACHED','STARTS_INSIDE']),
  /** Join the authored walk here from its original parking start, trimming a short head hook without editing it. */
  start:z.object({segment:z.number().int().nonnegative().max(4095),at:Coordinate}).strict().optional(),
  /** Retain the authored walk through `at` on segment `segment`; an extension may continue from that point. */
  cut:z.object({segment:z.number().int().nonnegative().max(4095),at:Coordinate}).strict().nullable(),
  /** The generated segment that finishes a walk stopping short; always the approach's last segment. */
  extensionId:z.string().min(1).max(512).nullable(),
  /** Extensions the owner generated and people have since edited: authored now, they stay in the walk before any new extension. */
  adoptedIds:z.array(z.string().min(1).max(512)).max(64).optional(),
  /** A person edited a cut-attached extension: preserve that interior attachment when it becomes authored. */
  adoptedJoins:z.array(z.object({segment:z.number().int().nonnegative().max(4095),
    nextSegment:z.number().int().positive().max(4095),at:Coordinate}).strict()).max(64).optional(),
  route:z.enum(['TRAIL','OSM','FREE']).nullable(),
  /** Straight distance from the retained authored end to the outline, when the walk stops short. */
  gapMetres:z.number().finite().nonnegative().nullable(),
  /** The published outline this was computed against. */
  outlineSha256:z.string().regex(/^[a-f0-9]{64}$/u),
}).strict();
export type ApproachTerminal=z.infer<typeof ApproachTerminalSchema>;

type Point=[number,number];
const copy=(c:ApproachPoint):Point=>[c[0]!,c[1]!];
const EARTH=6_371_008.8;
function metres(a:ApproachPoint,b:ApproachPoint){
  const r=Math.PI/180,f1=a[1]!*r,f2=b[1]!*r,df=f2-f1,dl=(b[0]!-a[0]!)*r;
  const h=Math.sin(df/2)**2+Math.cos(f1)*Math.cos(f2)*Math.sin(dl/2)**2;return 2*EARTH*Math.asin(Math.min(1,Math.sqrt(h)));
}
function nearestOn(points:readonly ApproachPoint[],point:ApproachPoint){
  let best:{coordinate:Point;edge:number;fraction:number;distance:number}|undefined;const x=Math.cos(point[1]!*Math.PI/180);
  for(let edge=0;edge<points.length-1;edge++){
    const a=points[edge]!,b=points[edge+1]!,dx=(b[0]!-a[0]!)*x,dy=b[1]!-a[1]!,length=dx*dx+dy*dy,
      t=length?Math.max(0,Math.min(1,((point[0]!-a[0]!)*x*dx+(point[1]!-a[1]!)*dy)/length)):0,
      coordinate:Point=[a[0]!+t*(b[0]!-a[0]!),a[1]!+t*(b[1]!-a[1]!)],distance=metres(coordinate,point);
    if(!best||distance<best.distance)best={coordinate,edge,fraction:t,distance};
  }
  return best;
}
/** The nearest point of the outline's rings (holes included) to a point. */
export function nearestOnOutline(polygon:SectorPolygon,point:ApproachPoint){
  const rings=polygon.type==='MultiPolygon'?polygon.coordinates.flat():polygon.coordinates;let best:ReturnType<typeof nearestOn>;
  for(const ring of rings){const found=ring.length>1?nearestOn(ring,point):undefined;if(found&&(!best||found.distance<best.distance))best=found;}
  return best;
}
/** 2.11.0 (route stubs; user 2026-11-21, Altos Picos): the point of a walk nearest its sector's outline, for a walk that
 * does not reach it: the walk segment holding it, the point, the nearest outline point, and their distance. Exact for
 * straight edges: two disjoint segments are nearest at an endpoint of one of them. */
export function walkNearestToOutline(segments:readonly (readonly ApproachPoint[])[],polygon:SectorPolygon){
  const rings=polygon.type==='MultiPolygon'?polygon.coordinates.flat():polygon.coordinates;
  let best:{segment:number;at:Point;border:Point;distance:number}|undefined;
  const consider=(segment:number,at:Point)=>{const border=nearestOnOutline(polygon,at);
    if(border&&(!best||border.distance<best.distance-1e-9))best={segment,at,border:border.coordinate,distance:border.distance};};
  segments.forEach((line,segment)=>{
    for(const point of line)consider(segment,copy(point));
    if(line.length>1)for(const ring of rings)for(const vertex of ring){const on=nearestOn(line,vertex);if(on)consider(segment,on.coordinate);}
  });
  return best;
}
/** A walk retained through `at` on segment `segment`: the segments before it, and that segment up to the point. */
export function walkThrough(segments:readonly (readonly ApproachPoint[])[],segment:number,at:ApproachPoint):Point[][]{
  const line=segments[segment]!,on=nearestOn(line,at);if(!on)return segments.slice(0,segment+1).map(l=>l.map(copy));
  const kept=line.slice(0,on.edge+1).map(copy);if(metres(kept.at(-1)!,at)>1e-3)kept.push(copy(at));
  return [...segments.slice(0,segment).map(l=>l.map(copy)),kept.length>1?kept:[copy(line[0]!),copy(at)]];
}
/** A line up to where it first reaches the sector; undefined when it never does. */
function toArrival(polygon:SectorPolygon,line:readonly ApproachPoint[]):Point[]|undefined{
  if(line.length<2)return undefined;
  const arrival=approachSectorArrival(polygon,line);if(!arrival)return undefined;
  // Retain only floating-point endpoint duplicates, so a reproducible Follow section stays byte-identical.
  if(lineMetres([arrival.coordinate,...line.slice(arrival.edge+1)])<=1e-6)return line.map(copy);
  const kept=line.slice(0,arrival.edge+1).map(copy);
  if(metres(kept.at(-1)!,arrival.coordinate)>1e-3)kept.push(arrival.coordinate);
  return kept.length>=2?kept:undefined;
}

export type TerminalRouting={
  /** Rockdev trails (other path segments) near the end: lines that may be followed to the border. */
  trails:readonly (readonly ApproachPoint[])[];
  /** A walk over the pinned way network from one point to another, or undefined when it has none. */
  connect?:(from:Point,to:Point)=>readonly ApproachPoint[]|undefined;
  /** A connected walk to the first reachable crossing of the published outline. */
  toOutline?:(from:Point,polygon:SectorPolygon,maximumMetres:number)=>readonly ApproachPoint[]|undefined;
  /** Retained for callers compiled against 1.13.54; no distance-only head trimming is performed. */
  parkingConnector?:boolean;
};
export type ComputedTerminal={terminal:Omit<ApproachTerminal,'extensionId'|'outlineSha256'|'adoptedIds'|'adoptedJoins'>;extension:Point[]|null;freeConnectors?:Point[][]};

/** The owner's border audit (2.4.6, user: "approaches end at the sector border, even as the border changes"): a walk as
 * drawn must start outside its sector, never enter it before its end, and end on the outline. */
export type ApproachBorderProblem='STARTS_INSIDE'|'ENTERS_BEFORE_END'|'ENDS_OFF_BORDER';
export function approachBorderCheck(coordinates:readonly ApproachPoint[],polygon:SectorPolygon):{ok:true}|{ok:false;problem:ApproachBorderProblem;metres:number|null}{
  if(coordinates.length<2)return {ok:false,problem:'ENDS_OFF_BORDER',metres:null};
  if(pointReachesSector(polygon,coordinates[0]!))return {ok:false,problem:'STARTS_INSIDE',metres:null};
  const arrival=approachSectorArrival(polygon,coordinates),end=coordinates.at(-1)!;
  if(!arrival)return {ok:false,problem:'ENDS_OFF_BORDER',metres:nearestOnOutline(polygon,end)?.distance??null};
  if(arrival.edge===coordinates.length-2&&metres(arrival.coordinate,end)<=.05)return {ok:true};
  // Metres of the drawn walk past its first arrival.
  let past=metres(arrival.coordinate,coordinates[arrival.edge+1]!);
  for(let i=arrival.edge+1;i<coordinates.length-1;i++)past+=metres(coordinates[i]!,coordinates[i+1]!);
  return {ok:false,problem:'ENTERS_BEFORE_END',metres:past};
}

/** The end of a walk (authored segments, in order) against its sector's outline. Pure: the owner stores the result. */
function computeApproachEnd(segments:readonly (readonly ApproachPoint[])[],polygon:SectorPolygon,routing:TerminalRouting):ComputedTerminal{
  const unreached=(gap:number|null,outcome:'UNREACHED'|'STARTS_INSIDE'='UNREACHED'):ComputedTerminal=>
    ({terminal:{outcome,cut:null,route:null,gapMetres:gap},extension:null});
  const walk:Point[]=[],starts:number[]=[];
  for(const line of segments){starts.push(Math.max(0,walk.length-1));walk.push(...(walk.length?line.slice(1):line).map(copy));}
  if(walk.length<2)return unreached(null);
  if(pointReachesSector(polygon,walk[0]!))return unreached(null,'STARTS_INSIDE');
  const arrival=approachSectorArrival(polygon,walk);
  if(arrival){
    const atEnd=arrival.edge===walk.length-2&&metres(arrival.coordinate,walk.at(-1)!)<=.02;
    if(atEnd)return {terminal:{outcome:'ON_BORDER',cut:null,route:null,gapMetres:null},extension:null};
    // The authored segment holding the crossing edge.
    let segment=0;for(let i=0;i<starts.length;i++)if(starts[i]!<=arrival.edge)segment=i;
    return {terminal:{outcome:'CROSSED',cut:{segment,at:arrival.coordinate},route:null,gapMetres:null},extension:null};
  }
  const end=walk.at(-1)!,border=nearestOnOutline(polygon,end);
  if(!border)return unreached(null);
  const gap=border.distance,limit=Math.min(APPROACH_TERMINAL_ROUTE_METRES,APPROACH_TERMINAL_ROUTE_RATIO*gap);
  const accept=(line:readonly ApproachPoint[]|undefined)=>{
    if(!line||line.length<2)return undefined;
    const joined:Point[]=[copy(end),...line.map(copy).filter((c,i)=>i>0||metres(c,end)>1e-3)];
    const reached=toArrival(polygon,joined);
    return reached&&lineMetres(reached)<=Math.max(limit,gap)+1e-6?reached:undefined;
  };
  // 1. A Rockdev trail passing the end, followed either way to where it first reaches the sector.
  let best:Point[]|undefined,freeConnectors:Point[][]=[];
  for(const trail of routing.trails){
    const on=trail.length>1?nearestOn(trail,end):undefined;if(!on||on.distance>APPROACH_TERMINAL_TRAIL_SNAP_METRES)continue;
    const forward=[on.coordinate,...trail.slice(on.edge+1).map(copy)],backward=[on.coordinate,...trail.slice(0,on.edge+1).reverse().map(copy)];
    for(const direction of [forward,backward]){const line=accept(direction);if(line&&(!best||lineMetres(line)<lineMetres(best))){best=line;freeConnectors=on.distance>1e-3?[line.slice(0,2)]:[];}}
  }
  if(best)return {terminal:{outcome:'EXTENDED',cut:null,route:'TRAIL',gapMetres:gap},extension:best,freeConnectors};
  // 2. Prefer an actual way/outline crossing. The nearest geometric border point may lie off the way.
  const routed=accept(routing.toOutline?.(copy(end),polygon,Math.max(limit,gap))??routing.connect?.(copy(end),border.coordinate));
  if(routed)return {terminal:{outcome:'EXTENDED',cut:null,route:'OSM',gapMetres:gap},extension:routed};
  // 3. A short straight step; beyond it nothing is drawn.
  if(gap<=APPROACH_TERMINAL_FREE_METRES)return {terminal:{outcome:'EXTENDED',cut:null,route:'FREE',gapMetres:gap},extension:[copy(end),border.coordinate]};
  return unreached(gap);
}

function joinedWalk(segments:readonly (readonly ApproachPoint[])[]){
  const walk:Point[]=[],starts:number[]=[];
  for(const line of segments){starts.push(Math.max(0,walk.length-1));walk.push(...(walk.length?line.slice(1):line).map(copy));}
  return {walk,starts};
}
/** Preserve the mapped/authored walk. Endpoint connection geometry is chosen by the routing boundary;
 * a shorter straight chord is not evidence that a mapped bend is a snapping artifact. */
export function computeApproachTerminal(segments:readonly (readonly ApproachPoint[])[],polygon:SectorPolygon,routing:TerminalRouting):ComputedTerminal{
  return computeApproachEnd(segments,polygon,routing);
}

/** Retain authored geometry through each adopted attachment. Empty entries preserve original segment indices. */
export function terminalAuthoredLines(segments:readonly (readonly ApproachPoint[])[],joins:ApproachTerminal['adoptedJoins']){
  const lines=segments.map(line=>line.map(copy));
  for(const join of joins??[]){
    if(join.nextSegment<=join.segment||join.nextSegment>=lines.length)continue;
    const line=lines[join.segment]!,next=lines[join.nextSegment]!,on=nearestOn(line,join.at);
    if(!on||on.distance>.05||!next.length||metres(next[0]!,join.at)>.05)continue;
    const retained=line.slice(0,on.edge+1);if(metres(retained.at(-1)!,join.at)>1e-3)retained.push(copy(join.at));
    lines[join.segment]=retained;
    for(let skipped=join.segment+1;skipped<join.nextSegment;skipped++)lines[skipped]=[];
  }
  return lines;
}
type StoredTerminal=Pick<ApproachTerminal,'cut'>&Partial<Pick<ApproachTerminal,'start'|'extensionId'|'adoptedJoins'>>;
/** Validate every retained attachment before resolving owner metadata; an off-line trim cannot hide a gap. */
export function continuousTerminalLine(segments:readonly (readonly ApproachPoint[])[],terminal:StoredTerminal|undefined|null){
  const hasExtension=Boolean(terminal?.extensionId)&&segments.length>1,authored=hasExtension?segments.slice(0,-1):segments,
    retained=terminalAuthoredLines(authored,terminal?.adoptedJoins);
  let end:ApproachPoint|undefined;
  for(let i=0;i<segments.length;i++){
    const points=i<retained.length?retained[i]!:segments[i]!;if(!points.length)continue;
    if(i===retained.length&&terminal?.cut)end=terminalLine(authored,{cut:terminal.cut,adoptedJoins:terminal.adoptedJoins}).at(-1);
    if(end&&(end[0]!==points[0]![0]||end[1]!==points[0]![1]))return undefined;
    end=points.at(-1);
  }
  return terminalLine(segments,terminal);
}
/** The stored walk: a parking join, retained authored segments, then the generated extension.
 * Stale trims that no longer lie on their authored segment are ignored until the owner recomputes them. */
export function terminalLine(segments:readonly (readonly ApproachPoint[])[],terminal:StoredTerminal|undefined|null):Point[]{
  const hasExtension=Boolean(terminal?.extensionId)&&segments.length>1,
    authored=terminalAuthoredLines(hasExtension?segments.slice(0,-1):segments,terminal?.adoptedJoins);
  const {walk,starts}=joinedWalk(authored);let kept=walk;
  const locate=(trim:{segment:number;at:Point})=>{
    if(trim.segment>=authored.length)return undefined;
    const from=starts[trim.segment]!,to=trim.segment+1<starts.length?starts[trim.segment+1]!:walk.length-1;
    const on=nearestOn(walk.slice(from,to+1),trim.at);return on&&on.distance<=.05?{edge:from+on.edge,fraction:on.fraction}:undefined;
  };
  const cut=terminal?.cut,cutAt=cut?locate(cut):undefined;
  if(cut&&cutAt){kept=walk.slice(0,cutAt.edge+1);if(metres(kept.at(-1)!,cut.at)>1e-3)kept.push(copy(cut.at));}
  const start=terminal?.start,startAt=start?locate(start):undefined;
  if(start&&startAt&&(!cutAt||startAt.edge+startAt.fraction<cutAt.edge+cutAt.fraction)){
    kept=[copy(walk[0]!),copy(start.at),...kept.slice(startAt.edge+1).filter((p,i)=>i>0||metres(p,start.at)>1e-3)];
  }
  if(hasExtension){const extension=segments.at(-1)!;
    // An edit that moved the attachment is rendered without its stale extension until the owner replans it.
    if(kept.length&&extension.length&&metres(kept.at(-1)!,extension[0]!)<=.05)kept=[...kept,...extension.slice(1).map(copy)];
  }
  return kept.length===1?[copy(kept[0]!),copy(kept[0]!)]:kept;
}
