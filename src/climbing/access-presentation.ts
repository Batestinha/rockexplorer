import type {ClimbingRecord} from './model.js';
import {approachLength,joinApproachCoordinates,sameApproachPosition,type ApproachCoordinate,type ApproachSection} from './approach-network.js';
import {continuousTerminalLine,terminalAuthoredLines,terminalLine,type ApproachTerminal} from './approach-terminal.js';

/** Whether an approach is drawn as its sector's preferred one. Interim rule (user 2026-11-19, Praia da Aroeira: "the
 * prefered approach being used completely errouneously"): a producer ranking it marked uncertain is no statement, so it
 * draws no preferred line until the owner's own derivation decides. */
/** One rule for drawing an approach as preferred: an approach awaiting an update from its producer is not (obsolete
 * records, 2026-11-19); a derived or source-stated preference (it carries a basis) is; an uncertain producer ranking is not. */
export function shownPreferred(record:Pick<ClimbingRecord,'approachPreference'|'approachClassification'|'obsolete'>):boolean{
  const preference=record.approachPreference;if(preference?.preferred!==true||record.obsolete)return false;
  return Boolean(preference.basis)||record.approachClassification?.preference.uncertain!==true;
}

export function hasEstimatedSection(sections:readonly ApproachSection[]|undefined):boolean{
  return sections?.some(s=>s.mode==='FREE'?s.path?.classification==='ESTIMATED_CONNECTOR':
    s.connectors.some(c=>c.path?.classification==='ESTIMATED_CONNECTOR'))??false;
}

/** Ranges are inclusive vertex indices. `routedRanges`: connectors Valhalla routed over mapped ways (drawn solid,
 * a walking path from OpenStreetMap via Valhalla). `unverifiedRanges`: connectors Valhalla definitely could not
 * route (dashed, "Unverified"); always inside `connectorRanges`. Both are present only when non-empty. */
export type PresentedApproach={coordinates:ApproachCoordinate[];connectorRanges:[number,number][];
  reconstructedRanges?:[number,number][];routedRanges?:[number,number][];unverifiedRanges?:[number,number][]};
/** What a path segment's Valhalla ROUTE comparison established, for presentation. */
export type ConnectorKind='ROUTED'|'NO_ROUTE';
export function connectorKind(segment:Pick<ClimbingRecord,'traceComparisons'>):ConnectorKind|undefined{
  const route=segment.traceComparisons?.find(c=>c.mode==='ROUTE');
  return route?.outcome==='ROUTED'||route?.outcome==='NO_ROUTE'?route.outcome:undefined;
}
// Explicitly cited private reconstruction. Never infer one from a generic FREE section,
// an old connector, a trace failure or someone's manually drawn imagery path.
function reconstructed(section:ApproachSection):boolean{
  if(section.mode!=='FREE')return false;
  const path=section.path;
  return path?.classification==='ESTIMATED_CONNECTOR'&&path.evidence.method==='PERMITTED_IMAGERY'&&
    path.sources.every(s=>s.permission==='ALLOWED')&&path.sources.some(s=>s.kind==='IMAGERY')&&
    path.sources.some(s=>s.kind==='GUIDEBOOK'&&/^rockingest:trail:v1:[0-9a-f]{64}$/.test(s.sourceId));
}
type EdgeKind=ConnectorKind|'RECONSTRUCTED'|undefined;
const rangesOf=(flags:readonly boolean[])=>{
  const ranges:[number,number][]=[];let start:number|undefined;
  for(let i=0;i<=flags.length;i++){
    if(flags[i]&&start===undefined)start=i;
    if(!flags[i]&&start!==undefined){ranges.push([start,i]);start=undefined;}
  }
  return ranges;
};
const sameLine=(a:readonly ApproachCoordinate[],b:readonly ApproachCoordinate[])=>a.length===b.length&&
  a.every((p,i)=>p[0]===b[i]![0]&&p[1]===b[i]![1]);

/** Mark declared connectors in their own section, preserving their coordinate order.
 * The centimetre tolerance is the section join contract, not a nearest-path search. */
function sectionEdges(section:ApproachSection):boolean[]|undefined{
  const edges=Array<boolean>(section.coordinates.length-1).fill(section.mode==='FREE'&&(section.path?.classification==='OFF_PATH'||section.path?.classification==='ESTIMATED_CONNECTOR'));
  if(section.mode!=='FOLLOW')return edges;
  let cursor=0;
  for(const connector of section.connectors){
    let found=-1;
    for(let i=cursor;i+connector.coordinates.length<=section.coordinates.length;i++){
      if(connector.coordinates.every((point,n)=>sameApproachPosition(point,section.coordinates[i+n]!))){found=i;break;}
    }
    if(found<0)return undefined;
    const end=found+connector.coordinates.length-1;
    // Repeated snap endpoints can differ by floating-point rounding. Preserve
    // every coordinate but do not draw a fictitious sub-millimetre connector.
    if(approachLength(connector.coordinates)>1e-3)for(let i=found;i<end;i++)edges[i]=true;
    cursor=end;
  }
  return edges;
}

/** One exact resolved line for every renderer. Connector ranges are inclusive
 * vertex indices carried through the owner's trims, never remapped to a nearby line.
 * Like terminalLine, stale off-line trims are ignored. Disconnected sections or
 * connector geometry inconsistent with its own section cannot be presented. */
export function presentApproachSections(parts:readonly (readonly ApproachSection[])[],terminal?:ApproachTerminal|null,
  kinds?:readonly (ConnectorKind|undefined)[]):PresentedApproach|undefined{
  if(!parts.length||parts.some(sections=>!sections.length||sections.some(s=>s.coordinates.length<2)))return undefined;
  // 2.4.6 (user, Ponta Atlântica: approaches end at the sector border): a walk that starts inside its sector is no way
  // to it, so it is not drawn (its card stays, as text).
  if(terminal?.outcome==='STARTS_INSIDE')return undefined;
  let lines:ApproachCoordinate[][];
  try{lines=parts.map(sections=>joinApproachCoordinates(sections.map(section=>section.coordinates)));}catch{return undefined;}
  const coordinates=continuousTerminalLine(lines,terminal);if(!coordinates||coordinates.length<2)return undefined;
  const edgeParts:boolean[][]=[],kindParts:EdgeKind[][]=[];
  for(const [part,sections] of parts.entries()){
    const edges:boolean[]=[];
    const partKinds:EdgeKind[]=[];
    for(const section of sections){const marked=sectionEdges(section);if(!marked)return undefined;edges.push(...marked);
      // 2.11.0 (rules 7): a route stub inside a ROUTED connector is the off-network remainder Valhalla could not route,
      // so it is drawn as unverified (dashed, "Não verificado"), not as the mapped path around it.
      const stub=kinds?.[part]==='ROUTED'&&section.mode==='FREE'&&section.path?.classification==='ESTIMATED_CONNECTOR';
      const kind:EdgeKind=stub||kinds?.[part]==='NO_ROUTE'?'NO_ROUTE':reconstructed(section)?'RECONSTRUCTED':kinds?.[part];
      partKinds.push(...marked.map(()=>kind));}
    edgeParts.push(edges);kindParts.push(partKinds);
  }
  const hasExtension=Boolean(terminal?.extensionId)&&lines.length>1,
    authored=terminalAuthoredLines(hasExtension?lines.slice(0,-1):lines,terminal?.adoptedJoins);
  // Adopted joins retain a prefix of their source segment, possibly ending at
  // an interpolated point on its last edge. Skipped segments retain no edges.
  const retainedEdges=authored.flatMap((line,i)=>edgeParts[i]!.slice(0,Math.max(0,line.length-1))),
    cut=terminalLine(authored,{cut:terminal?.cut??null}),
    started=terminalLine(authored,{cut:terminal?.cut??null,...(terminal?.start?{start:terminal.start}:{})});
  // A stored cut that does not land on the drawn walk is never answered with the whole walk (it would run past the
  // border): nothing is drawn, and the owner's border audit reports it.
  if(terminal?.cut&&(!cut.length||!sameApproachPosition(cut.at(-1)! as ApproachCoordinate,terminal.cut.at as ApproachCoordinate)))return undefined;
  const cutEdges=cut.slice(1).map((_p,i)=>retainedEdges[i]??false);
  const retainedKinds=authored.flatMap((line,i)=>kindParts[i]!.slice(0,Math.max(0,line.length-1))),
    cutKinds=cut.slice(1).map((_p,i)=>retainedKinds[i]);
  let edges=cutEdges,edgeKinds=cutKinds;
  if(!sameLine(cut,started)){
    // A stored start creates one explicit parking chord; the rest is the
    // unchanged suffix. Its edge indices shift by exactly the vertex delta.
    const offset=cut.length-started.length;
    edges=started.slice(1).map((_p,i)=>i===0?true:cutEdges[offset+i]??false);
    edgeKinds=started.slice(1).map((_p,i)=>i===0?undefined:cutKinds[offset+i]);
  }
  // terminalLine duplicates a sole retained vertex only when no extension is
  // attached. In the complete walk that placeholder is replaced by the extension.
  if(started.length===2&&sameLine([started[0]!],[started[1]!])&&coordinates.length>1&&
    !sameLine(coordinates.slice(0,2),started)){started.pop();edges=[];edgeKinds=[];}
  const appended=coordinates.length-started.length;
  if(appended<0||!sameLine(coordinates.slice(0,started.length),started))return undefined;
  if(appended){
    if(!hasExtension||appended!==lines.at(-1)!.length-1)return undefined;
    edges.push(...(terminal?.route==='FREE'?Array<boolean>(appended).fill(true):edgeParts.at(-1)!));
    // A free extension's kind is its own Valhalla comparison: an owner bridge over a definite NO_ROUTE is unverified
    // (dashed and labelled); a Rockdev-drawn free step carries none, so it stays a plain connector.
    edgeKinds.push(...kindParts.at(-1)!);
  }
  if(edges.length!==coordinates.length-1)return undefined;
  // A reconstruction remains an estimated leg even for clients without the new label.
  // Keep its endpoints separate from adjacent connectors and respect terminal trims.
  const reconstructedRanges=rangesOf(edgeKinds.map((kind,i)=>kind==='RECONSTRUCTED'&&edges[i]!)),
    connectorRanges=reconstructedRanges.length
      ?[...rangesOf(edges.map((yes,i)=>yes&&edgeKinds[i]!=='RECONSTRUCTED')),...reconstructedRanges].sort((a,b)=>a[0]-b[0])
      :rangesOf(edges),
    routedRanges=rangesOf(edgeKinds.map((kind,i)=>kind==='ROUTED'&&!edges[i])),
    unverifiedRanges=rangesOf(edgeKinds.map((kind,i)=>kind==='NO_ROUTE'&&edges[i]!));
  return {coordinates,connectorRanges,...(reconstructedRanges.length?{reconstructedRanges}:{}),...(routedRanges.length?{routedRanges}:{}),...(unverifiedRanges.length?{unverifiedRanges}:{})};
}

/** Resolve only the authorized graph. The displayed complete approach is the line the owner stores: its authored
 * segments, cut where they first enter the owning sector, or finished by the generated extension (its last segment)
 * that reaches the sector's published outline. Nothing is added or clipped here. */
export function approachPresentation(record:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>):PresentedApproach|null{
  if(record.kind!=='APPROACH'||!record.sectorId)return null;
  const owner=records.get(record.sectorId);
  if(!owner||owner.kind!=='SECTOR'||owner.stage==='ARCHIVED')return null;
  const parts:ApproachSection[][]=[];
  for(const id of record.segmentIds){
    const segment=records.get(id);
    if(!segment||segment.kind!=='PATH_SEGMENT'||segment.stage==='ARCHIVED'||!segment.line)return null;
    parts.push(segment.pathSections??[{mode:'FREE',coordinates:segment.line.coordinates}]);
  }
  const kinds=record.segmentIds.map(id=>connectorKind(records.get(id)!));
  return presentApproachSections(parts,record.approachTerminal,kinds.some(Boolean)?kinds:undefined)??null;
}

export function approachGeometry(record:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>){
  const presented=approachPresentation(record,records);
  return presented?{type:'LineString' as const,coordinates:presented.coordinates}:null;
}
