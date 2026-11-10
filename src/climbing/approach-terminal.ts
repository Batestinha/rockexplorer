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
  /** The walk enters the sector: it ends at `at`, on authored segment `segment` (an index into the authored segments). */
  cut:z.object({segment:z.number().int().nonnegative().max(4095),at:Coordinate}).strict().nullable(),
  /** The generated segment that finishes a walk stopping short; always the approach's last segment. */
  extensionId:z.string().min(1).max(512).nullable(),
  /** Extensions the owner generated and people have since edited: authored now, they stay in the walk before any new extension. */
  adoptedIds:z.array(z.string().min(1).max(512)).max(64).optional(),
  route:z.enum(['TRAIL','OSM','FREE']).nullable(),
  /** Straight distance from the authored end to the outline, when the walk stops short. */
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
/** A line up to where it first reaches the sector; undefined when it never does. */
function toArrival(polygon:SectorPolygon,line:readonly ApproachPoint[]):Point[]|undefined{
  if(line.length<2)return undefined;
  const arrival=approachSectorArrival(polygon,line);if(!arrival)return undefined;
  const kept=line.slice(0,arrival.edge+1).map(copy);
  if(metres(kept.at(-1)!,arrival.coordinate)>1e-3)kept.push(arrival.coordinate);
  return kept.length>=2?kept:undefined;
}

export type TerminalRouting={
  /** Rockdev trails (other path segments) near the end: lines that may be followed to the border. */
  trails:readonly (readonly ApproachPoint[])[];
  /** A walk over the pinned way network from one point to another, or undefined when it has none. */
  connect?:(from:Point,to:Point)=>readonly ApproachPoint[]|undefined;
};
export type ComputedTerminal={terminal:Omit<ApproachTerminal,'extensionId'|'outlineSha256'|'adoptedIds'>;extension:Point[]|null};

/** The end of a walk (authored segments, in order) against its sector's outline. Pure: the owner stores the result. */
export function computeApproachTerminal(segments:readonly (readonly ApproachPoint[])[],polygon:SectorPolygon,routing:TerminalRouting):ComputedTerminal{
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
  let best:Point[]|undefined;
  for(const trail of routing.trails){
    const on=trail.length>1?nearestOn(trail,end):undefined;if(!on||on.distance>APPROACH_TERMINAL_TRAIL_SNAP_METRES)continue;
    const forward=[on.coordinate,...trail.slice(on.edge+1).map(copy)],backward=[on.coordinate,...trail.slice(0,on.edge+1).reverse().map(copy)];
    for(const direction of [forward,backward]){const line=accept(direction);if(line&&(!best||lineMetres(line)<lineMetres(best)))best=line;}
  }
  if(best)return {terminal:{outcome:'EXTENDED',cut:null,route:'TRAIL',gapMetres:gap},extension:best};
  // 2. The mapped way network, aimed at the nearest point of the border.
  const routed=accept(routing.connect?.(copy(end),border.coordinate));
  if(routed)return {terminal:{outcome:'EXTENDED',cut:null,route:'OSM',gapMetres:gap},extension:routed};
  // 3. A short straight step; beyond it nothing is drawn.
  if(gap<=APPROACH_TERMINAL_FREE_METRES)return {terminal:{outcome:'EXTENDED',cut:null,route:'FREE',gapMetres:gap},extension:[copy(end),border.coordinate]};
  return unreached(gap);
}

/** The stored line of a walk with its terminal: authored segments up to the cut, then the extension (already a segment).
 * A cut that no longer lies on its segment (an edit the owner has not recomputed yet) leaves the walk whole. */
export function terminalLine(segments:readonly (readonly ApproachPoint[])[],terminal:Pick<ApproachTerminal,'cut'>|undefined|null):Point[]{
  const walk:Point[]=[],starts:number[]=[];
  for(const line of segments){starts.push(Math.max(0,walk.length-1));walk.push(...(walk.length?line.slice(1):line).map(copy));}
  const cut=terminal?.cut;
  if(!cut||cut.segment>=segments.length)return walk;
  const from=starts[cut.segment]!,to=cut.segment+1<starts.length?starts[cut.segment+1]!:walk.length-1;
  const on=nearestOn(walk.slice(from,to+1),cut.at);
  if(!on||on.distance>.05)return walk;
  const kept=walk.slice(0,from+on.edge+1);
  if(metres(kept.at(-1)!,cut.at)>1e-3)kept.push(copy(cut.at));
  return kept.length>=2?kept:[copy(cut.at),copy(cut.at)];
}
