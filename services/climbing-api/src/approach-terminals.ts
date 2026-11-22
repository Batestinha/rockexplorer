import {createHash,randomUUID} from 'node:crypto';
import {terminalAuthoredLines,terminalLine,computeApproachTerminal,nearestOnOutline,walkNearestToOutline,walkThrough,APPROACH_TERMINAL_TRAIL_SNAP_METRES,
  type ApproachTerminal,type ComputedTerminal} from '../../../dist/climbing/approach-terminal.js';
import {routeStubSection} from '../../../dist/climbing/climb-delivery.js';
import {segmentWalk,approachMetres,type ApproachCoordinate,type ApproachSection} from '../../../dist/climbing/approach-network.js';
import type {ClimbingRecord,RecordFields,TraceComparison} from '../../../dist/climbing/model.js';
import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import type {SectorPolygon} from '../../../dist/map/approach-clip.js';
import {authoredTrailLines} from './authored-parking-route.js';
import {ApproachNetworkUnavailable,type ImportApproachNetwork} from './approach-network-client.js';
import {computeApproachTerminalWithTrails} from '../../../dist/climbing/approach-terminal-routing.js';

/** Approaches end on their sector's published outline, as stored geometry.
 *
 * The plan reads the whole graph and the outlines the reconciler published, and for every complete approach computes
 * where its walk meets its sector (approach-terminal). It returns only the records whose stored terminal or generated
 * extension actually changes: an approach whose end is already right is never rewritten. The owner writes the result
 * as ordinary revisions, so replicas, Rockdev and RockDB receive it like any other edit. Authored segments are never
 * touched; a generated extension a person has since edited becomes theirs (adopted) and is never regenerated. */
export const APPROACH_TERMINAL_ACTOR='service:rockexplorer:approach-terminals';
export const APPROACH_TERMINAL_DECISION='approach-terminals:v1';

export type PublishedOutline={footprint:SectorPolygon;sha256:string};
export type TerminalPlanEntry={approachId:string;sectorId:string;
  /** OWN_END (2.9.0): a delivered walk on a sector with no border of its own keeps its own end; nothing is stored.
   * NO_WALK (r2111): the approach has no walk left, so the owner's end and extension are retired. */
  outcome:ApproachTerminal['outcome']|'OWN_END'|'NO_WALK';route:ApproachTerminal['route'];
  gapMetres:number|null;extensionId:string|null;changed:boolean;adopted:string[];
  /** Delivered by a producer (Rockingest): its own segments are never edited, only its stored end. */
  imported?:boolean;
  /** Why an end stays short of the border instead of reaching it: a finding for people, never a drawn line. */
  finding?:ImportedFinding|null;
  /** The stored end before this pass, so a preview reads before → after. */
  before?:{outcome:ApproachTerminal['outcome'];cut:[number,number]|null;route:ApproachTerminal['route'];gapMetres:number|null;extension:boolean}|null;
  /** Why the planned records were dropped (finding INVALID_PLAN). */
  error?:string};
export type ImportedFinding='STARTS_INSIDE'|'NO_BORDER'|'OUTSIDE_COVERAGE'|'NO_ROUTE_BEYOND_BOUND'|'ROUTE_TOO_LONG'|'INVALID_PLAN'|'SECTOR_WITHOUT_BORDER';
/** How far round a rock's point its ground reaches, when the rock has no outline (SECTOR_MARGIN_METRES in sector-outlines). */
export const ROCK_TARGET_METRES=15;
const ring=(x:number,y:number,metres:number):[number,number][]=>{const dy=metres/111_320,dx=metres/(111_320*Math.cos(y*Math.PI/180));
  const points=Array.from({length:32},(_,i)=>{const a=2*Math.PI*i/32;return [Math.round((x+dx*Math.cos(a))*1e9)/1e9,Math.round((y+dy*Math.sin(a))*1e9)/1e9] as [number,number];});
  return [...points,points[0]!];};
/** 2.10.0: an approach that names the rocks it reaches (rockIds) is judged at its end against the union of those rocks' areas:
 * each live rock's outline, or a PRECISE/APPROXIMATE point with ROCK_TARGET_METRES round it (a sketch point says only which
 * place), instead of a sector hull. Order-independent (e7 2026-11-21: one trail to Força na Verga and Moedinhas): rocks are
 * taken in id order, so the outline and its sha256 are the same whichever order rockIds lists them. Undefined without one.
 * The planner and the border audit share this, so the stored outlineSha256 matches. */
export function rockTargetOutline(approach:Pick<ClimbingRecord,'rockIds'>,graph:ReadonlyMap<string,RecordState>):PublishedOutline|undefined{
  const polygons:[number,number][][][]=[],used:string[]=[];
  for(const id of [...new Set(approach.rockIds??[])].sort()){const rock=graph.get(id)?.record;
    if(!rock||rock.stage==='ARCHIVED'||!['BOULDER','CLIFF'].includes(rock.kind))continue;
    const footprint=rock.spatial.footprint as SectorPolygon|null;
    if(footprint){polygons.push(...(footprint.type==='Polygon'?[footprint.coordinates]:footprint.coordinates) as [number,number][][][]);used.push(id);}
    else if(rock.spatial.point&&['PRECISE','APPROXIMATE'].includes(rock.spatial.precision)){
      polygons.push([ring(rock.spatial.point.coordinates[0],rock.spatial.point.coordinates[1],ROCK_TARGET_METRES)]);used.push(id);}
  }
  if(!polygons.length)return undefined;
  const footprint:SectorPolygon=polygons.length===1?{type:'Polygon',coordinates:polygons[0]!}:{type:'MultiPolygon',coordinates:polygons};
  return {footprint,sha256:createHash('sha256').update('rocks:'+used.join(',')+':'+JSON.stringify(footprint)).digest('hex')};
}
/** A sector has a border of its own when it states an outline (its own footprint) or a guide's boundary (GUIDEBOOK). Without
 * one, its drawn outline is only the hull of whatever of it has been delivered: one cliff gives a 15 m circle (Espinhaço,
 * 2026-11-21). */
export function sectorHasOwnBorder(sector:Pick<ClimbingRecord,'spatial'|'container'>):boolean{
  return Boolean(sector.spatial.footprint)||sector.container?.boundary.basis==='GUIDEBOOK';
}
export type TerminalPlan={changed:Map<string,RecordState>;created:Set<string>;entries:TerminalPlanEntry[];parkings:{parkingId:string;distanceMetres:number|null;covered:boolean}[];
  /** Imported approaches whose end needs Valhalla, which did not answer: left unchanged, and the pass is retried. */
  deferred:string[];
  /** The owner's computed approaches for sectors whose source states none (computed-approaches.ts). */
  computed?:import('./computed-approaches.js').ComputedApproachEntry[]};
type Router=Pick<ImportApproachNetwork,'forLines'>&Partial<Pick<ImportApproachNetwork,'authoredTrails'|'evidence'|'forPoints'>>;
/** A definite Valhalla NO_ROUTE may still be bridged by a dashed, straight estimated connector up to this length;
 * beyond it the end stays short with a finding (user 2026-11-18 rule (e), 2026-11-10 plausibility bound). */
export const IMPORTED_ESTIMATED_CONNECTOR_METRES=150;
type Point=[number,number];

/** A generated extension is an ordinary path segment, and access records require UUID segment identities: a stable
 * name-based UUID (version 5 layout) from the approach. 'approach-terminal-<hex>' (11-10, before 1.13.48) is legacy. */
export const extensionIdentity=(approachId:string,generation=0)=>{const h=createHash('sha256').update('approach-terminal:v2:'+approachId+(generation?':'+generation:'')).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-${(8|parseInt(h[16]!,16)&3).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const active=(state:RecordState|undefined):state is RecordState=>Boolean(state&&state.record.stage!=='ARCHIVED');
/** A generated extension stays the owner's until a person edits it. */
const stillGenerated=(state:RecordState|undefined)=>Boolean(state&&state.generatedByOwner&&!state.createdByHuman&&!Object.keys(state.corrections).length);
const box=(line:readonly (readonly number[])[])=>line.reduce<[number,number,number,number]>((b,p)=>
  [Math.min(b[0],p[0]!),Math.min(b[1],p[1]!),Math.max(b[2],p[0]!),Math.max(b[3],p[1]!)],[Infinity,Infinity,-Infinity,-Infinity]);
const near=(b:readonly number[],p:readonly number[],metres:number)=>{const dy=metres/111_320,dx=dy/Math.max(.1,Math.cos(p[1]!*Math.PI/180));
  return p[0]!>=b[0]!-dx&&p[0]!<=b[2]!+dx&&p[1]!>=b[1]!-dy&&p[1]!<=b[3]!+dy;};

export function extensionFields(approach:ClimbingRecord,sectorName:string,line:Point[],extensionId:string,outlineSha256:string,
  sections?:ApproachSection[],freeConnectors?:Point[][],valhalla?:{comparison:TraceComparison;estimated:boolean}):RecordFields{
  // The source is the deterministic owner rule, not a human survey. Epoch is the existing UNKNOWN-source
  // sentinel; never stamp the wall clock during planning (that would rewrite unchanged records on every pass).
  const offPath=(coordinates:Point[]):ApproachSection=>({mode:'FREE',coordinates,path:{schemaVersion:1,segmentId:extensionId,revision:1,classification:'OFF_PATH',
    sources:[{sourceId:'owner-terminal-v1',edition:outlineSha256,kind:'UNKNOWN',permission:'UNKNOWN',recordedAt:'1970-01-01T00:00:00.000Z'}],
    evidence:{method:'UNKNOWN',notes:'Generated connection from the retained approach endpoint to an existing mapped path.',photoIds:[]},attributes:{},derivedFrom:[]}});
  let pathSections=sections?.map(s=>s.mode==='FREE'&&!s.backing&&!s.path?offPath(s.coordinates):s);
  // An imported walk's end over Valhalla: its route comparison draws it (solid when ROUTED); a definite NO_ROUTE
  // bridge is an estimated connector, drawn dashed as unverified.
  if(valhalla?.estimated){const free=offPath(line) as Extract<ApproachSection,{mode:'FREE'}>;
    pathSections=[{...free,path:{...free.path!,classification:'ESTIMATED_CONNECTOR',evidence:{...free.path!.evidence,
      notes:'Estimated straight connector to the sector border: Valhalla has no route here (definite NO_ROUTE).'}}} as ApproachSection];}
  if(!pathSections&&freeConnectors?.length&&line.length>2){pathSections=[offPath(line.slice(0,2)),{mode:'FREE',backing:'ROCKDEV',coordinates:line.slice(1)}];}
  return {kind:'PATH_SEGMENT',name:`${sectorName}: approach end`.slice(0,240),description:'',parentId:approach.parentId,visibility:approach.visibility,
    stage:approach.stage,generated:true,spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],
    line:{type:'LineString',coordinates:line},...(pathSections?{pathSections}:{}),...(valhalla?{traceComparisons:[valhalla.comparison]}:{})} as RecordFields;
}
const withoutRevision=(record:ClimbingRecord)=>{const {revision:_r,...rest}=record;return rest;};

type ImportedAnswer={computed:ComputedTerminal;valhalla?:{comparison:TraceComparison;estimated:boolean};finding:ImportedFinding|null};
const shortOf=(gap:number):ComputedTerminal=>({terminal:{outcome:'UNREACHED',cut:null,route:null,gapMetres:gap},extension:null});
/** The end of a walk a producer delivered (user 2026-11-19: "approaches are supposed to end at the sector's border, even as
 * the sector's border changes over time"; 11-10: imported included). Its delivered segments are never edited: the owner
 * stores only where the walk meets the CURRENT outline.
 * - It crosses the outline: cut at the first crossing (removes geometry, adds none). On the border: as it is.
 * - It stops short: only Valhalla's path reaches the border (rule v4), never a Rockdev trail or a free search. A definite
 *   NO_ROUTE is bridged by a dashed estimated connector up to IMPORTED_ESTIMATED_CONNECTOR_METRES; beyond that, outside
 *   coverage, or a route longer than the terminal bound, the end stays short with a finding.
 * - Valhalla unavailable: DEFERRED (unchanged, retried). The same outline and gap as the stored end: UNCHANGED, so a pass
 *   never asks Valhalla again, or rewrites a proof, for an end that did not move. */
async function importedEnd(lines:Point[][],outline:PublishedOutline,router:Router|undefined,sourceId:string|undefined,
  previous:ApproachTerminal|undefined,extensionLive:boolean,stubTail=false):Promise<ImportedAnswer|'DEFERRED'|'UNCHANGED'>{
  const base=computeApproachTerminal(lines,outline.footprint,{trails:[]});
  if(base.terminal.outcome==='STARTS_INSIDE')return {computed:base,finding:'STARTS_INSIDE'};
  // 2.11.0 (rules 7; user 2026-11-21, Altos Picos): a walk delivered with a route stub at its end follows the mapped path
  // as far as it brings it toward the sector. When that path passes nearer the outline than the stub's own unverified
  // remainder, the walk is cut at the path's point nearest the outline and finished straight to the border from there
  // (a dashed NO_ROUTE end, or Valhalla's path where it reaches). A path that enters the sector is cut where it enters.
  if(stubTail){
    const routed=lines.map((line,i)=>i===lines.length-1?line.slice(0,-1):line);
    const reach=routed.at(-1)!.length>=2?computeApproachTerminal(routed,outline.footprint,{trails:[]}):undefined;
    const near=reach&&reach.terminal.gapMetres!==null?walkNearestToOutline(routed,outline.footprint):undefined;
    if(near){
      const routedEnd=routed.at(-1)!.at(-1)!,stubEnd=lines.at(-1)!.at(-1)!;
      const remainder=base.terminal.outcome==='CROSSED'&&base.terminal.cut?approachMetres(routedEnd,base.terminal.cut.at as Point):
        approachMetres(routedEnd,stubEnd)+(base.terminal.gapMetres??0);
      if(near.distance<remainder-1e-6){
        const answer=await toOutline(walkThrough(routed,near.segment,near.at),near.at,near.border,near.distance,
          {segment:near.segment,at:near.at},outline,router,sourceId,previous,extensionLive);
        if(answer==='DEFERRED'||answer==='UNCHANGED'||answer.computed.terminal.outcome!=='UNREACHED')return answer;
      }
    }
  }
  const gap=base.terminal.gapMetres;if(gap===null)return {computed:base,finding:null};
  const end=lines.filter(line=>line.length).at(-1)!.at(-1)!,border=nearestOnOutline(outline.footprint,end);
  if(!border)return {computed:shortOf(gap),finding:'NO_BORDER'};
  return toOutline(lines,end,border.coordinate as Point,gap,null,outline,router,sourceId,previous,extensionLive);
}
/** A walk end that stops short of the outline, finished over Valhalla from `end` to the outline point `border`. `cut`: the
 * walk is retained only through that point (2.11.0 route-stub ends); the extension continues from it. */
async function toOutline(lines:Point[][],end:Point,border:Point,gap:number,cut:ApproachTerminal['cut'],outline:PublishedOutline,
  router:Router|undefined,sourceId:string|undefined,previous:ApproachTerminal|undefined,extensionLive:boolean):Promise<ImportedAnswer|'DEFERRED'|'UNCHANGED'>{
  const sameCut=canonicalValue(previous?.cut??null)===canonicalValue(cut);
  if(previous&&sameCut&&previous.outlineSha256===outline.sha256&&previous.gapMetres!==null&&Math.abs(previous.gapMetres-gap)<1e-6&&
    (previous.outcome==='UNREACHED'||previous.outcome==='EXTENDED'&&Boolean(previous.extensionId)&&extensionLive))return 'UNCHANGED';
  if(!router?.evidence||!sourceId)return 'DEFERRED';
  let evidence:Awaited<ReturnType<NonNullable<Router['evidence']>>>;
  try{evidence=await router.evidence(sourceId,{requestId:randomUUID(),point:end,route:{from:end,to:border}});}
  catch(error){if(error instanceof ApproachNetworkUnavailable)return 'DEFERRED';throw error;}
  const route=evidence.route;
  if(evidence.coverage!=='INSIDE'||!route||route.status==='OUTSIDE_COVERAGE')return {computed:shortOf(gap),finding:'OUTSIDE_COVERAGE'};
  const comparison=(last:number,outcome:'ROUTED'|'NO_ROUTE'):TraceComparison=>({mode:'ROUTE',proofSha256:evidence.proofSha256,
    graphSha256:evidence.graphSha256??null,first:0,last,outcome});
  const withCut=(answer:ImportedAnswer):ImportedAnswer=>cut&&answer.computed.terminal.outcome==='EXTENDED'?
    {...answer,computed:{...answer.computed,terminal:{...answer.computed.terminal,cut}}}:answer;
  if(route.status==='ROUTED'){
    const routed=computeApproachTerminal(lines,outline.footprint,{trails:[],connect:()=>route.coordinates as Point[]});
    if(routed.terminal.route==='OSM'&&routed.extension)return withCut({computed:routed,valhalla:{comparison:comparison(routed.extension.length-1,'ROUTED'),estimated:false},finding:null});
    return {computed:shortOf(gap),finding:'ROUTE_TOO_LONG'};
  }
  if(gap<=IMPORTED_ESTIMATED_CONNECTOR_METRES)return withCut({computed:{terminal:{outcome:'EXTENDED',cut:null,route:'FREE',gapMetres:gap},
    extension:[[end[0],end[1]],[border[0]!,border[1]!]]},valhalla:{comparison:comparison(1,'NO_ROUTE'),estimated:true},finding:null});
  return {computed:shortOf(gap),finding:'NO_ROUTE_BEYOND_BOUND'};
}
/** A delivered segment whose ROUTED connector ends in a route stub (rules 7): its last section is the stub. */
export function routeStubTail(segment:Pick<ClimbingRecord,'traceComparisons'|'pathSections'>):boolean{
  const sections=segment.pathSections??[];
  return Boolean(segment.traceComparisons?.some(c=>c.mode==='ROUTE'&&c.outcome==='ROUTED'))&&sections.length>1&&routeStubSection(sections.at(-1));
}
/** The owner requests the Valhalla evidence for the ends it stores under its own source identity (a stable name-based
 * UUID): a producer's source id need not be a UUID (legacy guide sources are names), and the proof is the owner's. */
export const OWNER_TERMINAL_EVIDENCE_SOURCE=extensionIdentity('owner-terminal-evidence');
const beforeOf=(terminal:ApproachTerminal|undefined)=>terminal?{outcome:terminal.outcome,cut:terminal.cut?[terminal.cut.at[0],terminal.cut.at[1]] as [number,number]:null,
  route:terminal.route,gapMetres:terminal.gapMetres===null?null:Math.round(terminal.gapMetres*10)/10,extension:Boolean(terminal.extensionId)}:null;

export async function planApproachTerminals(graph:ReadonlyMap<string,RecordState>,outlines:ReadonlyMap<string,PublishedOutline>,
  router:Router|undefined,only?:ReadonlySet<string>,features:{wayDistance?:boolean}={}):Promise<TerminalPlan>{
  const changed=new Map<string,RecordState>(),created=new Set<string>(),entries:TerminalPlanEntry[]=[],parkings:TerminalPlan['parkings']=[],deferred:string[]=[];
  // Only independent authored portions can supply a trail continuation. Source/free connector geometry is
  // not mapped trail evidence; pedestrian access is checked before using any portion.
  const trails=[...graph.values()].flatMap(state=>authoredTrailLines(state,'PUBLIC').map(line=>({id:state.record.id,line,box:box(line)})));
  for(const state of [...graph.values()].sort((a,b)=>a.record.id.localeCompare(b.record.id))){
    const approach=state.record;
    if(!active(state)||approach.kind!=='APPROACH'||!approach.sectorId||only&&!only.has(approach.id))continue;
    // A producer's delivered walk keeps its segments and classification; the owner maintains only its end against the
    // current outline (importedEnd). This supersedes the 2026-11-18 skip (user 2026-11-19).
    const imported=approach.approachClassification?.owner==='ROCKINGEST'||state.contributions.some(c=>!c.withdrawn);
    const sector=graph.get(approach.sectorId),rockTarget=rockTargetOutline(approach,graph),outline=rockTarget??outlines.get(approach.sectorId);
    if(!active(sector)||sector.record.kind!=='SECTOR'||!outline)continue;
    const previous=state.derivations?.approachTerminal,adopted=[...previous?.adoptedIds??[]],joins=[...previous?.adoptedJoins??[]];
    let extensionId=previous?.extensionId??null;const extension=extensionId?graph.get(extensionId):undefined;
    // A legacy extension identity is not a UUID and breaks access records: it is archived and drawn again as a UUID segment.
    const legacy=extensionId&&!UUID.test(extensionId)?extensionId:null;
    const adopting=Boolean(extensionId&&extension&&!stillGenerated(extension)&&active(extension));
    if(adopting){adopted.push(extensionId!);extensionId=null;}
    if(legacy&&extensionId===legacy)extensionId=null;
    const owned=new Set([...adopted,...extensionId?[extensionId]:[],...legacy&&!adopted.includes(legacy)?[legacy]:[]]);
    const authored=[...approach.segmentIds.filter(id=>!owned.has(id)),...adopted];
    // r2111 (e7 2026-11-22, Monte da Cruz): with no walk left (a producer re-delivered the approach without one, as 19h does
    // for a whole-walk straight line, or its segments were removed) there is nothing to extend. The owner's own end is
    // retired: its generated extension is archived and the stored end dropped. Kept, the projection still drew it (66 m of
    // straight "not verified" line from nowhere to the border). An extension people adopted is theirs and counts as walk.
    if(!authored.length){
      const pending=new Map<string,RecordState>();
      for(const id of new Set([...extensionId?[extensionId]:[],...legacy?[legacy]:[]])){
        const own=graph.get(id);
        if(own&&stillGenerated(own)&&active(own)){
          const next:RecordState={...own,derivations:{...own.derivations,stage:'ARCHIVED'} as RecordFields};
          pending.set(id,{...next,record:resolveRecordState(next)});
        }
      }
      if(previous){const {approachTerminal:_dropped,...rest}=state.derivations??{},next:RecordState={...state,derivations:rest};
        pending.set(approach.id,{...next,record:resolveRecordState(next)});}
      if(pending.size){
        for(const [id,next] of pending)changed.set(id,next);
        entries.push({approachId:approach.id,sectorId:approach.sectorId,outcome:'NO_WALK',route:null,gapMetres:null,extensionId:null,
          changed:true,adopted:[],imported,finding:null,before:beforeOf(previous)});
      }
      continue;
    }
    // The walk as drawn (2.4.6): each segment's sections joined, else its line, so the cut lands on the drawn line.
    const original=authored.map(id=>graph.get(id)).filter(active).filter(s=>s.record.kind==='PATH_SEGMENT'&&s.record.line)
      .map(s=>segmentWalk(s.record) as Point[]|undefined).filter((walk):walk is Point[]=>Boolean(walk&&walk.length>=2));
    if(!original.length||original.length!==authored.length)continue;
    if(adopting&&previous?.cut)joins.push({...previous.cut,nextSegment:authored.length-1});
    const lines=terminalAuthoredLines(original,joins);
    const end=lines.at(-1)!.at(-1)!,mine=new Set(approach.segmentIds);
    let computed:ComputedTerminal&{extensionSections?:ApproachSection[]},valhalla:ImportedAnswer['valhalla'],finding:ImportedFinding|null=null;
    // 2.9.0 (e7 2026-11-21, Espinhaço): a sector with no border of its own is drawn round whatever of it has been delivered,
    // so a delivered walk that stops short of that hull is neither EXTENDED to it nor marked short (UNREACHED): it keeps its
    // own end (no stored end) and an owner extension is retired. A cut where it crosses the hull and a start inside stay as
    // they are; walks people drew in Rockdev keep today's rule. Not when people adopted part of an extension.
    const keepsOwnEnd=imported&&!rockTarget&&!sectorHasOwnBorder(sector.record)&&!adopted.length&&!joins.length;
    // 2.11.0: the last delivered segment ends in a route stub (rules 7).
    const last=graph.get(authored.at(-1)!)?.record,stubTail=Boolean(imported&&last&&!adopted.length&&!joins.length&&routeStubTail(last));
    const keepOwnEnd=()=>{
      const pending=new Map<string,RecordState>(),retired=legacy&&!adopted.includes(legacy)?legacy:extensionId;
      if(retired&&extension&&stillGenerated(extension)&&active(extension)){
        const fields={...extension.derivations,stage:'ARCHIVED'} as RecordFields,next:RecordState={...extension,derivations:fields};
        pending.set(retired,{...next,record:resolveRecordState(next)});
      }
      if(previous){const {approachTerminal:_dropped,...rest}=state.derivations??{},next:RecordState={...state,derivations:rest};
        pending.set(approach.id,{...next,record:resolveRecordState(next)});}
      for(const [id,next] of pending)changed.set(id,next);
      entries.push({approachId:approach.id,sectorId:approach.sectorId!,outcome:'OWN_END',route:null,gapMetres:null,extensionId:null,
        changed:pending.size>0,adopted,imported:true,finding:'SECTOR_WITHOUT_BORDER',before:beforeOf(previous)});
    };
    // An end marked short is measured against that same partial hull ("ends 363 m from the sector", Espinhaço's Baieta
    // walks, e7 2026-11-21), so it keeps its own end too: no label, no stored end.
    if(keepsOwnEnd){
      const base=computeApproachTerminal(lines,outline.footprint,{trails:[]});
      // A route stub on such a sector runs to the sector's own point (2.11.0): it keeps its own end, never cut at the hull.
      if(base.terminal.outcome!=='STARTS_INSIDE'&&(base.terminal.gapMetres!==null||stubTail)){keepOwnEnd();continue;}
    }
    if(imported){
      const answer=await importedEnd(lines,outline,router,OWNER_TERMINAL_EVIDENCE_SOURCE,previous,Boolean(extension&&active(extension)&&stillGenerated(extension)),stubTail);
      if(answer==='DEFERRED'){deferred.push(approach.id);continue;}
      if(answer==='UNCHANGED'){entries.push({approachId:approach.id,sectorId:approach.sectorId,outcome:previous!.outcome,route:previous!.route,
        gapMetres:previous!.gapMetres===null?null:Math.round(previous!.gapMetres*10)/10,extensionId:previous!.extensionId,changed:false,adopted,
        imported,finding:previous!.outcome==='UNREACHED'?'NO_ROUTE_BEYOND_BOUND':null,before:beforeOf(previous)});continue;}
      ({computed,valhalla,finding}=answer);
      if(keepsOwnEnd&&(computed.terminal.outcome==='EXTENDED'||computed.terminal.outcome==='UNREACHED')){keepOwnEnd();continue;}
    }else{
      const nearby=trails.filter(t=>!mine.has(t.id)&&near(t.box,end,APPROACH_TERMINAL_TRAIL_SNAP_METRES+1)).map(t=>t.line);
      let sections:ApproachSection[]=[];
      computed=computeApproachTerminalWithTrails(lines,outline.footprint,{authoredSections:sections,trails:nearby});
      if(router?.authoredTrails&&computed.terminal.gapMetres!==null){
        sections=await router.authoredTrails(end as ApproachCoordinate);
        computed=computeApproachTerminalWithTrails(lines,outline.footprint,{authoredSections:sections,trails:nearby});
      }
      if(router&&computed.terminal.gapMetres!==null&&computed.terminal.route!=='TRAIL'){
        const network=await router.forLines([[end as ApproachCoordinate,end as ApproachCoordinate]]);
        if(network)computed=computeApproachTerminalWithTrails(lines,outline.footprint,{authoredSections:sections,trails:nearby,router:network});
      }
    }
    const extensionSections=computed.extensionSections;
    const nextExtension=computed.extension?(extensionId??extensionIdentity(approach.id,adopted.length)):null;
    const terminal:ApproachTerminal={...computed.terminal,extensionId:nextExtension,
      ...(adopted.length?{adoptedIds:adopted}:{}),...(joins.length?{adoptedJoins:joins}:{}),outlineSha256:outline.sha256};
    // One approach's planned records failing validation (a stale owner extension whose sections no longer reproduce its
    // line) must not block every other approach's end: they are dropped, reported, and the pass completes.
    const pending=new Map<string,RecordState>(),fresh=new Set<string>();
    let touched=false;
    try{
      // The generated extension: created, rewritten in place, or archived when the walk no longer needs it.
      if(nextExtension&&computed.extension){
        const fields=extensionFields(approach,sector.record.name,computed.extension,nextExtension,outline.sha256,computed.terminal.route!=='FREE'&&extensionSections&&
          canonicalValue(extensionSections.flatMap((s,i)=>i?s.coordinates.slice(1):s.coordinates))===canonicalValue(computed.extension)?extensionSections:undefined,computed.freeConnectors,valhalla),existing=graph.get(nextExtension);
        const {visibility:_visibility,...derivations}=fields;
        if(!existing){
          pending.set(nextExtension,{record:{...fields,id:nextExtension,revision:1} as ClimbingRecord,createdByHuman:false,generatedByOwner:true,
            contributions:[],corrections:{},derivations});fresh.add(nextExtension);touched=true;
        }else if(canonicalValue(existing.derivations)!==canonicalValue(derivations)){
          const next:RecordState={...existing,derivations};
          pending.set(nextExtension,{...next,record:resolveRecordState(next)});touched=true;
        }
      }
      const retired=legacy&&!adopted.includes(legacy)?legacy:extensionId;
      if(retired&&retired!==nextExtension&&extension&&stillGenerated(extension)&&active(extension)){
        const fields={...extension.derivations,stage:'ARCHIVED'} as RecordFields,next:RecordState={...extension,derivations:fields};
        pending.set(retired,{...next,record:resolveRecordState(next)});touched=true;
      }
      const nextApproach:RecordState={...state,derivations:{...state.derivations,approachTerminal:terminal}};
      const resolved=resolveRecordState(nextApproach);
      if(canonicalValue(withoutRevision(resolved))!==canonicalValue(withoutRevision(approach))||canonicalValue(previous)!==canonicalValue(terminal)){
        pending.set(approach.id,{...nextApproach,record:resolved});touched=true;
      }
    }catch(error){
      entries.push({approachId:approach.id,sectorId:approach.sectorId,outcome:terminal.outcome,route:terminal.route,
        gapMetres:terminal.gapMetres===null?null:Math.round(terminal.gapMetres*10)/10,extensionId:previous?.extensionId??null,changed:false,adopted,
        finding:'INVALID_PLAN',error:(error instanceof Error?error.message:String(error)).replace(/\s+/gu,' ').slice(0,300),
        ...(imported?{imported:true,before:beforeOf(previous)}:{})});
      continue;
    }
    for(const [id,next] of pending)changed.set(id,next);for(const id of fresh)created.add(id);
    entries.push({approachId:approach.id,sectorId:approach.sectorId,outcome:terminal.outcome,route:terminal.route,
      gapMetres:terminal.gapMetres===null?null:Math.round(terminal.gapMetres*10)/10,extensionId:terminal.extensionId,changed:touched,adopted,
      ...(imported?{imported:true,finding,before:beforeOf(previous)}:{})});
  }
  // Parkings: how far each is from a way cars can use, on the pinned network (the import policy holds one too far off).
  // One network for the whole pass, and only for parkings not yet measured on this network release: building a routing
  // graph per parking kept up to four large ones in memory and ran the owner out of heap (11-10 16:44).
  if(router){
    const candidates=[...graph.values()].filter(state=>active(state)&&state.record.kind==='PARKING'&&state.record.spatial.point&&!only)
      .sort((a,b)=>a.record.id.localeCompare(b.record.id));
    // The release is read from a one-point probe (cached shards), so unchanged parkings cost nothing.
    const first=candidates[0]?.record.spatial.point?.coordinates as ApproachCoordinate|undefined;
    const release=first?(router.forPoints?await router.forPoints([],PARKING_ROAD_SEARCH_METRES):await router.forLines([[first,first]]))?.binding.releaseId:undefined;
    // Measured again: a new release; a "no way" that may have come from a shard the run skipped (11-19 Sintra: Place P1 lies
    // ON the EN247-3 yet read "no way within 1 km"); and, once its readers are checked, a parking without its any-way distance.
    // Unmeasured and "no way" parkings go first, so the run's byte budget reaches them (11-20: the 9 Sintra parkings stored
    // covered:false sat after others' shards and were skipped on every pass).
    const urgency=(state:RecordState)=>{const road=state.derivations?.parkingRoad;return !road?0:!road.covered?1:road.networkReleaseId!==release?2:3;};
    const due=candidates.filter(state=>{const road=state.derivations?.parkingRoad;
      return !road||road.networkReleaseId!==release||!road.covered||features.wayDistance===true&&road.wayDistanceMetres===undefined;})
      .sort((a,b)=>urgency(a)-urgency(b)||a.record.id.localeCompare(b.record.id));
    // `nearest` reads only the shard(s) the parking lies in, so that is all a run fetches for it: the ±1 km cross it used to
    // request fetched neighbours nearest never reads and spent the budget (79 lines beyond it, 11-20).
    const at=(state:RecordState)=>state.record.spatial.point!.coordinates as ApproachCoordinate;
    const network=!release||!due.length?undefined:router.forPoints?await router.forPoints(due.map(at),PARKING_ROAD_SEARCH_METRES):
      await router.forLines(due.map(state=>[at(state),at(state)]));
    if(network)for(const state of due){
      const parking=state.record,p=parking.spatial.point!.coordinates as ApproachCoordinate;
      // A shard this run did not hold (its byte or time budget) says nothing: keep what is stored and measure it next pass.
      if(network.holds&&!network.holds(p))continue;
      const found=network.nearest(p,PARKING_ROAD_SEARCH_METRES,true),way=network.nearest(p,PARKING_ROAD_SEARCH_METRES,false),covered=Boolean(found||way);
      const road={distanceMetres:found?Math.round(found.distanceMetres*10)/10:null,searchedMetres:PARKING_ROAD_SEARCH_METRES,covered,networkReleaseId:network.binding.releaseId,
        ...(features.wayDistance?{wayDistanceMetres:way?Math.round(way.distanceMetres*10)/10:null}:{})};
      if(canonicalValue(state.derivations?.parkingRoad)===canonicalValue(road))continue;
      const next:RecordState={...state,derivations:{...state.derivations,parkingRoad:road}};
      changed.set(parking.id,{...next,record:resolveRecordState(next)});
      parkings.push({parkingId:parking.id,distanceMetres:road.distanceMetres,covered});
    }
  }
  return {changed,created,entries,parkings,deferred};
}
export const PARKING_ROAD_SEARCH_METRES=1000;

/** Approaches whose generated extension no longer continues their walk, because a person or a source moved the
 * segment before it, written without the extension until the pass draws a new one. Without this, the graph's
 * continuity check would refuse the very edit that moved the segment (2026-11-10). Revisions follow `current`. */
export function detachBrokenExtensions(proposed:ReadonlyMap<string,RecordState>,current:ReadonlyMap<string,RecordState>):Map<string,RecordState>{
  const fixed=new Map<string,RecordState>();
  for(const state of proposed.values()){
    const approach=state.record,terminal=state.derivations?.approachTerminal;
    if(approach.kind!=='APPROACH'||approach.stage==='ARCHIVED'||!terminal?.extensionId||approach.segmentIds.at(-1)!==terminal.extensionId)continue;
    const authored=approach.segmentIds.slice(0,-1).map(id=>proposed.get(id)?.record.line?.coordinates);
    const extension=proposed.get(terminal.extensionId)?.record.line?.coordinates[0];
    const end=authored.every((line):line is NonNullable<typeof line>=>Boolean(line))?
      terminalLine(authored,{cut:terminal.cut,adoptedJoins:terminal.adoptedJoins}).at(-1):undefined;
    if(!end||!extension||(end[0]===extension[0]&&end[1]===extension[1]))continue;
    const {extensionId:_dropped,...kept}=terminal;
    const derivations={...state.derivations};
    if(kept.adoptedIds?.length)derivations.approachTerminal={...kept,extensionId:null,cut:null};else delete derivations.approachTerminal;
    const next:RecordState={...state,derivations};
    fixed.set(approach.id,{...next,record:{...resolveRecordState(next),revision:(current.get(approach.id)?.record.revision??0)+1}});
  }
  return fixed;
}
