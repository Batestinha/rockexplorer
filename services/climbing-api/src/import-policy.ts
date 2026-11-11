import {approachMetres} from '../../../dist/climbing/approach-network.js';
import type {ClimbingRecord} from '../../../dist/climbing/model.js';
import type {RecordState} from '../../../dist/climbing/record-state.js';
import {outlineAround} from '../../../dist/source-place-tree.js';
import {ROUGH_POSITION_METRES,PROVISIONAL_REACH_METRES} from './sector-outlines.js';

/** What an import must bring before the owner shows it to anyone but an editor.
 *
 * An editor's draft stays private until it is complete; an import follows the same
 * rule. A problem belongs to a boulder and says how it is climbed (a description or
 * a topo). A boulder holds at least one such problem. A sector holds at least one
 * such boulder, and is served by a parking and an approach. Each container level
 * sits in the next. What falls short is held back as a private draft, with the
 * reason recorded, so the producer or an editor can complete it; a person's own
 * publication decision (a visibility correction) still wins.
 *
 * Geography is checked on what the source fixes on the ground: positions it prints
 * or links, not the arrangement of its sketch. A parking inside the ground its
 * sector's boulders cover is held back; two sectors of different areas whose
 * boulders cover the same ground are reported, and the display keeps them apart. */
export const IMPORT_FINDING_CODES=[
  'route_without_parent','pitch_without_route','cliff_without_routes','route_grade_unresolved',
  'problem_without_boulder','problem_without_description_or_topo',
  'boulder_without_problems','boulder_unplaced','boulder_sketch_position',
  'sector_without_boulders','sector_without_parking','sector_without_approach','sector_overlaps_foreign_sector',
  'container_without_content','approach_without_path','approach_without_parking','parking_inside_sector','parking_unplaced',
  'parking_placed_by_owner','approach_walked_by_owner','sector_whereabouts_only','boulder_position_contradicts_sector',
  'approach_border_unreached','approach_starts_inside_sector','parking_far_from_sectors','parking_off_road',
  'grade_unclear','grade_overview','grade_misread','source_maps_capped',
] as const;
/** A stated boulder position this far from every other boulder of its sector, and nearer another sector's, contradicts
 * the guide's grouping: a misread coordinate or a wrong sector, raised so the reading is checked. */
export const CONTRADICTION_METRES=50;
export type ImportFindingCode=typeof IMPORT_FINDING_CODES[number];
/** Findings that keep the record a private draft until they are resolved. */
// A problem a guide names (and usually grades) exists even without a description or topo: that is reported, not held.
export const HOLDING_CODES:ReadonlySet<ImportFindingCode>=new Set<ImportFindingCode>([
  'problem_without_boulder','boulder_without_problems','route_without_parent','pitch_without_route','cliff_without_routes',
  'sector_without_boulders','container_without_content','parking_inside_sector','parking_far_from_sectors','parking_off_road']);
/** A parking farther than this from every way cars can use is not a parking: held private and reviewed. */
export const PARKING_ROAD_METRES=150;
/** A parking this far from every sector it serves is not where people park for them: held private and reviewed. */
export const PARKING_PLAUSIBLE_METRES=5000;
export type ImportFinding={recordId:string;code:ImportFindingCode;detail:Record<string,unknown>};
export type ImportPolicy={
  /** Records the owner keeps private until their holding findings are resolved. */
  held:ReadonlyMap<string,readonly ImportFindingCode[]>;
  findings:readonly ImportFinding[];
};

const PHYSICAL=new Set(['BOULDER','LOW_CLIFF']);
/** How far the ground a sector's boulders cover extends past them, as the source tree draws it. */
export const SECTOR_GROUND_MARGIN_METRES=25;
type Point=[number,number];
type Ring=Point[];

const imported=(state:RecordState)=>!state.createdByHuman&&state.record.stage!=='ARCHIVED'&&
  (state.contributions.some(c=>!c.withdrawn)||state.generatedByOwner===true);
const inRing=(ring:readonly Point[],x:number,y:number)=>{let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i]!,b=ring[j]!;
    if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;}
  return inside;};
const segmentsCross=(a:Point,b:Point,c:Point,d:Point)=>{
  const side=(p:Point,q:Point,r:Point)=>Math.sign((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]));
  return side(a,b,c)!==side(a,b,d)&&side(c,d,a)!==side(c,d,b);};
/** Two rings share ground when one holds a vertex of the other or their edges cross. */
export function ringsOverlap(a:readonly Point[],b:readonly Point[]):boolean{
  if(a.length<4||b.length<4)return false;
  const box=(ring:readonly Point[])=>[Math.min(...ring.map(p=>p[0])),Math.min(...ring.map(p=>p[1])),Math.max(...ring.map(p=>p[0])),Math.max(...ring.map(p=>p[1]))] as const;
  const ba=box(a),bb=box(b);
  if(ba[0]>bb[2]||bb[0]>ba[2]||ba[1]>bb[3]||bb[1]>ba[3])return false;
  if(a.some(p=>inRing(b,p[0],p[1]))||b.some(p=>inRing(a,p[0],p[1])))return true;
  for(let i=0;i<a.length-1;i++)for(let j=0;j<b.length-1;j++)if(segmentsCross(a[i]!,a[i+1]!,b[j]!,b[j+1]!))return true;
  return false;
}

/** The ground a sector's boulders cover: those the source fixes on the ground, not its sketch's arrangement. */
function sectorGround(sector:ClimbingRecord,children:readonly ClimbingRecord[]):Ring|null{
  const fixed=children.filter(c=>PHYSICAL.has(c.kind)&&c.spatial.point&&c.spatial.precision!=='SKETCH'&&c.spatial.precision!=='UNKNOWN')
    .map(c=>c.spatial.point!.coordinates as Point);
  if(fixed.length<3)return null;
  const outline=outlineAround(fixed,SECTOR_GROUND_MARGIN_METRES);
  return outline?outline.coordinates[0] as Ring:null;
}

export function evaluateImportPolicy(states:ReadonlyMap<string,RecordState>):ImportPolicy{
  const held=new Map<string,ImportFindingCode[]>(),findings:ImportFinding[]=[];
  const ids=[...states.keys()].sort();
  const active=new Map<string,ClimbingRecord>();
  for(const id of ids){const state=states.get(id)!;if(state.record.stage!=='ARCHIVED')active.set(id,state.record);}
  const children=new Map<string,ClimbingRecord[]>();
  for(const id of ids){const record=active.get(id);if(record?.parentId)children.set(record.parentId,[...(children.get(record.parentId)??[]),record]);}
  const note=(record:ClimbingRecord,code:ImportFindingCode,detail:Record<string,unknown>={})=>{
    findings.push({recordId:record.id,code,detail});
    if(HOLDING_CODES.has(code))held.set(record.id,[...(held.get(record.id)??[]),code]);
  };
  const acceptable=(record:ClimbingRecord)=>!held.has(record.id);
  const of=(parentId:string,kinds:readonly string[])=>(children.get(parentId)??[]).filter(c=>kinds.includes(c.kind));
  for(const id of ids){const state=states.get(id)!,r=active.get(id);if(!r||!imported(state))continue;
    const parent=r.parentId?active.get(r.parentId):undefined;
    if(r.kind==='PITCH'&&parent?.kind!=='ROUTE')note(r,'pitch_without_route');
    if(r.kind==='ROUTE'&&!['CLIFF','SECTOR'].includes(parent?.kind??''))note(r,'route_without_parent');
    if(r.gradeConversion?.status==='UNRESOLVED')note(r,'route_grade_unresolved',{source:r.gradeConversion.source});
  }
  for(const id of ids){const state=states.get(id)!,r=active.get(id);if(r?.kind==='CLIFF'&&imported(state)&&!of(id,['ROUTE']).some(acceptable))note(r,'cliff_without_routes');}
  // Problems first: a boulder's standing depends on them, a sector's on its boulders, and so on up.
  for(const id of ids){
    const state=states.get(id)!,record=active.get(id);if(!record||record.kind!=='PROBLEM'||!imported(state))continue;
    const parent=record.parentId?active.get(record.parentId):undefined;
    if(!parent||!PHYSICAL.has(parent.kind))note(record,'problem_without_boulder',{parentKind:parent?.kind??null});
    const topo=record.media.some(m=>m.kind==='TOPO'&&m.status!=='ARCHIVED')||
      Boolean(parent?.media.some(m=>m.kind==='TOPO'&&m.status!=='ARCHIVED'&&m.problemIds.includes(record.id)));
    if(!record.description.trim()&&!topo)note(record,'problem_without_description_or_topo');
  }
  for(const id of ids){
    const state=states.get(id)!,record=active.get(id);if(!record||!PHYSICAL.has(record.kind)||!imported(state))continue;
    const problems=of(id,['PROBLEM']),ready=problems.filter(acceptable);
    if(!ready.length)note(record,'boulder_without_problems',{problems:problems.length});
    if(!record.spatial.point)note(record,'boulder_unplaced');
    else if(record.spatial.precision==='SKETCH')note(record,'boulder_sketch_position',{horizontalUncertaintyMetres:record.spatial.horizontalUncertaintyMetres});
  }
  // A guide groups boulders that stand together. A position that says otherwise is an alarm about the reading.
  const placed=[...active.values()].filter(r=>PHYSICAL.has(r.kind)&&r.spatial.point&&r.parentId);
  const rough=(r:ClimbingRecord)=>r.spatial.precision==='SKETCH'||(r.spatial.horizontalUncertaintyMetres??0)>ROUGH_POSITION_METRES;
  const at=(r:ClimbingRecord)=>r.spatial.point!.coordinates as Point;
  const metres=(a:Point,b:Point)=>Math.hypot((a[0]-b[0])*111_320*Math.cos((a[1]+b[1])/360*Math.PI),(a[1]-b[1])*110_540);
  const placedBy=new Map<string,ClimbingRecord[]>();for(const r of placed)placedBy.set(r.parentId!,[...(placedBy.get(r.parentId!)??[]),r]);
  for(const boulder of placed){
    if(!imported(states.get(boulder.id)!))continue;
    const p=at(boulder),fixed=(placedBy.get(boulder.parentId!)??[]).filter(o=>o.id!==boulder.id&&!rough(o));
    if(!rough(boulder)){
      if(!fixed.length)continue;
      const own=Math.min(...fixed.map(o=>metres(p,at(o))));if(own<=CONTRADICTION_METRES)continue;
      let other:ClimbingRecord|undefined,otherMetres=own;
      for(const o of placed)if(o.parentId!==boulder.parentId&&!rough(o)&&Math.abs(at(o)[1]-p[1])<0.01){const m=metres(p,at(o));if(m<otherMetres){otherMetres=m;other=o;}}
      if(other)note(boulder,'boulder_position_contradicts_sector',{reading:'stated',ownMetres:Math.round(own),
        otherSectorId:other.parentId,otherMetres:Math.round(otherMetres)});
      continue;
    }
    const parent=active.get(boulder.parentId!),anchor=fixed.length?fixed.map(at):parent?.spatial.point?[parent.spatial.point.coordinates as Point]:[];
    if(!anchor.length)continue;
    const middle:Point=[anchor.reduce((t,a)=>t+a[0],0)/anchor.length,anchor.reduce((t,a)=>t+a[1],0)/anchor.length];
    const allowed=Math.max(...anchor.map(a=>metres(middle,a)))+PROVISIONAL_REACH_METRES,distance=metres(middle,p);
    // Drawn near the anchor either way; only a calculation well beyond any sector's size is an alarm about the reading.
    if(distance>allowed+ROUGH_POSITION_METRES)note(boulder,'boulder_position_contradicts_sector',{reading:'calculated',metres:Math.round(distance),
      allowedMetres:Math.round(allowed),horizontalUncertaintyMetres:boulder.spatial.horizontalUncertaintyMetres});
  }
  const parkingBySector=new Map<string,ClimbingRecord[]>(),approachBySector=new Map<string,ClimbingRecord[]>();
  for(const record of active.values()){
    if(record.kind==='PARKING')for(const sector of record.sectorIds)parkingBySector.set(sector,[...(parkingBySector.get(sector)??[]),record]);
    if(record.kind==='APPROACH'&&record.sectorId)approachBySector.set(record.sectorId,[...(approachBySector.get(record.sectorId)??[]),record]);
  }
  const grounds=new Map<string,Ring>();
  for(const id of ids){
    const state=states.get(id)!,record=active.get(id);if(!record||record.kind!=='SECTOR')continue;
    const ground=sectorGround(record,children.get(id)??[]);if(ground)grounds.set(id,ground);
    if(!imported(state))continue;
    const boulders=of(id,[...PHYSICAL]),ready=[...boulders,...of(id,['CLIFF','ROUTE'])].filter(acceptable);
    if(!ready.length)note(record,'sector_without_boulders',{boulders:boulders.length});
    // A sector drawn where the guide's sketch hangs, its boulders arranged inside: a picture of the guide, not a position.
    if(record.spatial.precision==='SKETCH'&&record.spatial.footprint&&!boulders.some(b=>b.spatial.point&&['PRECISE','APPROXIMATE'].includes(b.spatial.precision)))
      note(record,'sector_whereabouts_only',{horizontalUncertaintyMetres:record.spatial.horizontalUncertaintyMetres,sketchBoulders:boulders.filter(b=>b.spatial.precision==='SKETCH').length});
    if(!parkingBySector.has(id))note(record,'sector_without_parking');
    if(!approachBySector.has(id))note(record,'sector_without_approach');
  }
  const sectors=[...grounds.keys()];
  for(let i=0;i<sectors.length;i++)for(let j=i+1;j<sectors.length;j++){
    const a=active.get(sectors[i]!)!,b=active.get(sectors[j]!)!;
    if(a.parentId===b.parentId||!ringsOverlap(grounds.get(a.id)!,grounds.get(b.id)!))continue;
    for(const [sector,other] of [[a,b],[b,a]] as const)if(imported(states.get(sector.id)!))note(sector,'sector_overlaps_foreign_sector',{otherSectorId:other.id,otherParentId:other.parentId});
  }
  for(const kind of ['AREA','REGION'] as const)for(const id of ids){
    const state=states.get(id)!,record=active.get(id);if(!record||record.kind!==kind||!imported(state))continue;
    const members=of(id,[kind==='AREA'?'SECTOR':'AREA']),ready=members.filter(acceptable);
    if(!ready.length)note(record,'container_without_content',{members:members.length});
  }
  for(const id of ids){
    const state=states.get(id)!,record=active.get(id);if(!record||!imported(state))continue;
    if(record.kind==='APPROACH'){
      if(!record.segmentIds.length)note(record,'approach_without_path');
      else if(record.segmentIds.every(id=>active.get(id)?.generated))note(record,'approach_walked_by_owner',{segmentIds:record.segmentIds});
      if(!record.parkingId)note(record,'approach_without_parking');
    }
    if(record.kind==='PARKING'){
      if(!record.spatial.point){note(record,'parking_unplaced');continue;}
      if(record.generated)note(record,'parking_placed_by_owner',{horizontalUncertaintyMetres:record.spatial.horizontalUncertaintyMetres});
      const [x,y]=record.spatial.point.coordinates;
      const inside=[...grounds].filter(([,ring])=>inRing(ring,x,y)).map(([sector])=>sector);
      if(inside.length)note(record,'parking_inside_sector',{sectorIds:inside});
      const served=record.sectorIds.map(id=>active.get(id)?.spatial.point?.coordinates).filter((p):p is [number,number]=>Boolean(p));
      if(served.length){const nearest=Math.min(...served.map(p=>approachMetres([x,y],p)));
        if(nearest>PARKING_PLAUSIBLE_METRES)note(record,'parking_far_from_sectors',{nearestMetres:Math.round(nearest)});}
      const road=record.parkingRoad;
      // Only where the network maps ways here: an uncovered area says nothing about the parking.
      if(road?.covered&&(road.distanceMetres===null||road.distanceMetres>PARKING_ROAD_METRES))
        note(record,'parking_off_road',{distanceMetres:road.distanceMetres===null?null:Math.round(road.distanceMetres),searchedMetres:road.searchedMetres});
    }
  }
  // Every approach, imported or drawn: one whose end the owner could not bring onto its sector's outline is reviewed.
  for(const id of ids){
    const record=active.get(id),terminal=record?.kind==='APPROACH'?record.approachTerminal:undefined;if(!terminal)continue;
    if(terminal.outcome==='UNREACHED')note(record!,'approach_border_unreached',{gapMetres:terminal.gapMetres===null?null:Math.round(terminal.gapMetres*10)/10,sectorId:record!.sectorId});
    if(terminal.outcome==='STARTS_INSIDE')note(record!,'approach_starts_inside_sector',{sectorId:record!.sectorId});
  }
  // A place merged from several source places shows the first three guide maps; the ones dropped are listed here.
  for(const id of ids){const state=states.get(id)!,record=active.get(id);if(!record||!state.providerMedia?.length)continue;
    const maps:{mapId:string;id:string;sourceId:string;page:number}[]=[];
    for(const media of state.providerMedia.flatMap(snapshot=>snapshot.media))
      if(media.kind==='SOURCE_MAP'&&media.source&&!maps.some(m=>m.mapId===media.source!.mapId))
        maps.push({mapId:media.source.mapId,id:media.id,sourceId:media.source.sourceId,page:media.source.page});
    if(maps.length>3)note(record,'source_maps_capped',{reason:'cap',kept:maps.slice(0,3).map(m=>m.mapId),dropped:maps.slice(3)});
  }
  // What a guide's grade reading reports for review: never a change to the grade an entry states.
  for(const id of ids){const record=active.get(id);if(record?.kind!=='PROBLEM'||!record.sourceGradeFindings?.length)continue;
    for(const kind of ['unclear','overview','misread'] as const){const found=record.sourceGradeFindings.filter(f=>f.kind===kind);
      if(found.length)note(record,`grade_${kind}`,{printed:found.map(f=>f.printed),pages:found.map(f=>f.page),entryGrade:found[0]!.entryGrade});}}
  findings.sort((a,b)=>a.recordId.localeCompare(b.recordId)||a.code.localeCompare(b.code));
  return {held,findings};
}
