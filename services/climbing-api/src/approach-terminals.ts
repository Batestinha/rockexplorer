import {createHash} from 'node:crypto';
import {computeApproachTerminal,terminalAuthoredLines,terminalLine,APPROACH_TERMINAL_TRAIL_SNAP_METRES,APPROACH_TERMINAL_ROUTE_METRES,type ApproachTerminal} from '../../../dist/climbing/approach-terminal.js';
import {DEFAULT_APPROACH_SNAP_RADIUS_METRES,approachMetres,type ApproachCoordinate,type ApproachSection} from '../../../dist/climbing/approach-network.js';
import type {ClimbingRecord,RecordFields} from '../../../dist/climbing/model.js';
import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import type {SectorPolygon} from '../../../dist/map/approach-clip.js';
import {authoredTrailLines,authoredSectionTrailLines,authoredParkingRoute} from './authored-parking-route.js';
import type {ImportApproachNetwork} from './approach-network-client.js';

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
export type TerminalPlanEntry={approachId:string;sectorId:string;outcome:ApproachTerminal['outcome'];route:ApproachTerminal['route'];
  gapMetres:number|null;extensionId:string|null;changed:boolean;adopted:string[]};
export type TerminalPlan={changed:Map<string,RecordState>;created:Set<string>;entries:TerminalPlanEntry[];parkings:{parkingId:string;distanceMetres:number|null;covered:boolean}[]};
type Router=Pick<ImportApproachNetwork,'forLines'>&Partial<Pick<ImportApproachNetwork,'authoredTrails'>>;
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

function extensionFields(approach:ClimbingRecord,sectorName:string,line:Point[],extensionId:string,outlineSha256:string,
  sections?:ApproachSection[],freeConnectors?:Point[][]):RecordFields{
  // The source is the deterministic owner rule, not a human survey. Epoch is the existing UNKNOWN-source
  // sentinel; never stamp the wall clock during planning (that would rewrite unchanged records on every pass).
  const offPath=(coordinates:Point[]):ApproachSection=>({mode:'FREE',coordinates,path:{schemaVersion:1,segmentId:extensionId,revision:1,classification:'OFF_PATH',
    sources:[{sourceId:'owner-terminal-v1',edition:outlineSha256,kind:'UNKNOWN',permission:'UNKNOWN',recordedAt:'1970-01-01T00:00:00.000Z'}],
    evidence:{method:'UNKNOWN',notes:'Generated connection from the retained approach endpoint to an existing mapped path.',photoIds:[]},attributes:{},derivedFrom:[]}});
  let pathSections=sections?.map(s=>s.mode==='FREE'&&!s.backing&&!s.path?offPath(s.coordinates):s);
  if(!pathSections&&freeConnectors?.length&&line.length>2){pathSections=[offPath(line.slice(0,2)),{mode:'FREE',backing:'ROCKDEV',coordinates:line.slice(1)}];}
  return {kind:'PATH_SEGMENT',name:`${sectorName}: approach end`.slice(0,240),description:'',parentId:approach.parentId,visibility:approach.visibility,
    stage:approach.stage,generated:true,spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],
    line:{type:'LineString',coordinates:line},...(pathSections?{pathSections}:{})} as RecordFields;
}
const withoutRevision=(record:ClimbingRecord)=>{const {revision:_r,...rest}=record;return rest;};

export async function planApproachTerminals(graph:ReadonlyMap<string,RecordState>,outlines:ReadonlyMap<string,PublishedOutline>,
  router:Router|undefined,only?:ReadonlySet<string>):Promise<TerminalPlan>{
  const changed=new Map<string,RecordState>(),created=new Set<string>(),entries:TerminalPlanEntry[]=[],parkings:TerminalPlan['parkings']=[];
  // Only independent authored portions can supply a trail continuation. Source/free connector geometry is
  // not mapped trail evidence; pedestrian access is checked before using any portion.
  const trails=[...graph.values()].flatMap(state=>authoredTrailLines(state,'PUBLIC').map(line=>({id:state.record.id,line,box:box(line)})));
  for(const state of [...graph.values()].sort((a,b)=>a.record.id.localeCompare(b.record.id))){
    const approach=state.record;
    if(!active(state)||approach.kind!=='APPROACH'||!approach.sectorId||only&&!only.has(approach.id))continue;
    // Imported approach geometry/classification is a producer decision. A
    // background owner pass must not invalidate its delivered distance basis.
    if(approach.approachClassification?.owner==='ROCKINGEST')continue;
    const sector=graph.get(approach.sectorId),outline=outlines.get(approach.sectorId);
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
    const original=authored.map(id=>graph.get(id)).filter(active).filter(s=>s.record.kind==='PATH_SEGMENT'&&s.record.line).map(s=>s.record.line!.coordinates);
    if(!original.length||original.length!==authored.length)continue;
    if(adopting&&previous?.cut)joins.push({...previous.cut,nextSegment:authored.length-1});
    const lines=terminalAuthoredLines(original,joins);
    const end=lines.at(-1)!.at(-1)!,mine=new Set(approach.segmentIds);
    const nearby=trails.filter(t=>!mine.has(t.id)&&near(t.box,end,APPROACH_TERMINAL_TRAIL_SNAP_METRES+1)).map(t=>t.line);
    const first=graph.get(authored[0]!)!.record,parkingConnector=first.generated&&lines.length>1&&
      Boolean(first.pathSections?.length&&first.pathSections.every(section=>section.mode==='FREE'));
    let connector:((from:Point,to:Point)=>ApproachCoordinate[]|undefined)|undefined,extensionSections:ApproachSection[]|undefined;
    const computedFirst=computeApproachTerminal(lines,outline.footprint,{trails:nearby,parkingConnector});
    let computed=computedFirst;
    if(router?.authoredTrails&&computed.terminal.gapMetres!==null){
      // The saved approach may traverse only the first part of a Rockdev trail. Its full current
      // continuation lives in the editor's existing network, not in the owner's approach segment.
      const sections=await router.authoredTrails(end as ApproachCoordinate);
      nearby.push(...authoredSectionTrailLines(sections));
      computed=computeApproachTerminal(lines,outline.footprint,{trails:nearby,parkingConnector});
      if(computed.terminal.route==='TRAIL'&&computed.extension){
        const followed=authoredParkingRoute(new Map(),end as Point,computed.extension.at(-1)!,'PUBLIC',
          APPROACH_TERMINAL_TRAIL_SNAP_METRES,APPROACH_TERMINAL_ROUTE_METRES,sections);
        const distinct=(points:ApproachCoordinate[])=>points.filter((point,i)=>i===0||approachMetres(point,points[i-1]!)>1e-6),
          expected=distinct(computed.extension),actual=followed&&distinct(followed.coordinates);
        if(followed&&actual?.length===expected.length&&actual.every((point,i)=>approachMetres(point,expected[i]!)<1e-3)){
          computed={...computed,extension:followed.coordinates};extensionSections=followed.sections;
        }
      }
    }
    // The way network is fetched only for a gap the trails and a short step do not already settle.
    if(router&&computed.terminal.gapMetres!==null&&computed.terminal.route!=='TRAIL'){
      const network=await router.forLines([[end as ApproachCoordinate,end as ApproachCoordinate]]);
      if(network){connector=(from,to)=>{const result=network.connect(from,to,DEFAULT_APPROACH_SNAP_RADIUS_METRES);extensionSections=result?.sections;return result?.coordinates;};
        computed=computeApproachTerminal(lines,outline.footprint,{trails:nearby,connect:connector,parkingConnector,
          ...(network.toOutline?{toOutline:(from:Point,polygon:SectorPolygon,maximum:number)=>{const result=network.toOutline!(from,polygon,DEFAULT_APPROACH_SNAP_RADIUS_METRES,maximum);extensionSections=result?.sections;return result?.coordinates;}}:{})});}
    }
    const nextExtension=computed.extension?(extensionId??extensionIdentity(approach.id,adopted.length)):null;
    const terminal:ApproachTerminal={...computed.terminal,extensionId:nextExtension,
      ...(adopted.length?{adoptedIds:adopted}:{}),...(joins.length?{adoptedJoins:joins}:{}),outlineSha256:outline.sha256};
    let touched=false;
    // The generated extension: created, rewritten in place, or archived when the walk no longer needs it.
    if(nextExtension&&computed.extension){
      const fields=extensionFields(approach,sector.record.name,computed.extension,nextExtension,outline.sha256,computed.terminal.route!=='FREE'&&extensionSections&&
        canonicalValue(extensionSections.flatMap((s,i)=>i?s.coordinates.slice(1):s.coordinates))===canonicalValue(computed.extension)?extensionSections:undefined,computed.freeConnectors),existing=graph.get(nextExtension);
      const {visibility:_visibility,...derivations}=fields;
      if(!existing){
        changed.set(nextExtension,{record:{...fields,id:nextExtension,revision:1} as ClimbingRecord,createdByHuman:false,generatedByOwner:true,
          contributions:[],corrections:{},derivations});created.add(nextExtension);touched=true;
      }else if(canonicalValue(existing.derivations)!==canonicalValue(derivations)){
        const next:RecordState={...existing,derivations};
        changed.set(nextExtension,{...next,record:resolveRecordState(next)});touched=true;
      }
    }
    const retired=legacy&&!adopted.includes(legacy)?legacy:extensionId;
    if(retired&&retired!==nextExtension&&extension&&stillGenerated(extension)&&active(extension)){
      const fields={...extension.derivations,stage:'ARCHIVED'} as RecordFields,next:RecordState={...extension,derivations:fields};
      changed.set(retired,{...next,record:resolveRecordState(next)});touched=true;
    }
    const nextApproach:RecordState={...state,derivations:{...state.derivations,approachTerminal:terminal}};
    const resolved=resolveRecordState(nextApproach);
    if(canonicalValue(withoutRevision(resolved))!==canonicalValue(withoutRevision(approach))||canonicalValue(previous)!==canonicalValue(terminal)){
      changed.set(approach.id,{...nextApproach,record:resolved});touched=true;
    }
    entries.push({approachId:approach.id,sectorId:approach.sectorId,outcome:terminal.outcome,route:terminal.route,
      gapMetres:terminal.gapMetres===null?null:Math.round(terminal.gapMetres*10)/10,extensionId:terminal.extensionId,changed:touched,adopted});
  }
  // Parkings: how far each is from a way cars can use, on the pinned network (the import policy holds one too far off).
  // One network for the whole pass, and only for parkings not yet measured on this network release: building a routing
  // graph per parking kept up to four large ones in memory and ran the owner out of heap (11-10 16:44).
  if(router){
    const candidates=[...graph.values()].filter(state=>active(state)&&state.record.kind==='PARKING'&&state.record.spatial.point&&!only)
      .sort((a,b)=>a.record.id.localeCompare(b.record.id));
    const dy=PARKING_ROAD_SEARCH_METRES/111_320,box=(p:ApproachCoordinate):ApproachCoordinate[][]=>{const dx=dy/Math.cos(p[1]*Math.PI/180);
      return [[[p[0]-dx,p[1]],[p[0]+dx,p[1]]],[[p[0],p[1]-dy],[p[0],p[1]+dy]],[[p[0]-dx,p[1]-dy],[p[0]+dx,p[1]+dy]],[[p[0]-dx,p[1]+dy],[p[0]+dx,p[1]-dy]]];};
    // The release is read from a one-point probe (cached shards), so unchanged parkings cost nothing.
    const first=candidates[0]?.record.spatial.point?.coordinates as ApproachCoordinate|undefined;
    const release=first?(await router.forLines([[first,first]]))?.binding.releaseId:undefined;
    const due=candidates.filter(state=>!state.derivations?.parkingRoad||state.derivations.parkingRoad.networkReleaseId!==release);
    const network=release&&due.length?await router.forLines(due.flatMap(state=>box(state.record.spatial.point!.coordinates as ApproachCoordinate))):undefined;
    if(network)for(const state of due){
      const parking=state.record,p=parking.spatial.point!.coordinates as ApproachCoordinate;
      const found=network.nearest(p,PARKING_ROAD_SEARCH_METRES,true),covered=Boolean(found||network.nearest(p,PARKING_ROAD_SEARCH_METRES,false));
      const road={distanceMetres:found?Math.round(found.distanceMetres*10)/10:null,searchedMetres:PARKING_ROAD_SEARCH_METRES,covered,networkReleaseId:network.binding.releaseId};
      if(canonicalValue(state.derivations?.parkingRoad)===canonicalValue(road))continue;
      const next:RecordState={...state,derivations:{...state.derivations,parkingRoad:road}};
      changed.set(parking.id,{...next,record:resolveRecordState(next)});
      parkings.push({parkingId:parking.id,distanceMetres:road.distanceMetres,covered});
    }
  }
  return {changed,created,entries,parkings};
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
