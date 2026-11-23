import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import type {ClimbingRecord} from '../../../dist/climbing/model.js';
import {isRopedClimb} from '../../../dist/climbing/roped-model.js';
import {isProjectGrade,statesProject} from '../../../dist/climbing/grade-normalize.js';
import {isLegacyContribution} from '../../../dist/climbing/obsolete.js';

/** One-off owner repairs (a2, 2026-11-20). Each plans from the stored graph, changes only what it names and re-resolves the
 * record through core, so the result is what a delivery would produce. A record whose re-resolution would change anything
 * else is left alone and reported: a repair never carries unrelated drift. */
export type RecordRepairKind='approach-placeholder-names'|'project-routes'|'archive-placeholders';
export type RecordRepairEntry={id:string;kind:string;stage:string;name:string;detail:Record<string,unknown>};
export type RecordRepairPlan={changed:Map<string,RecordState>;entries:RecordRepairEntry[];excluded:Record<string,number>};

/** The fields each repair may change; the revision always moves. */
const ALLOWED:Record<RecordRepairKind,ReadonlySet<string>>={
  'approach-placeholder-names':new Set(['name']),
  'project-routes':new Set(['grade','gradeConversion','ratings']),
  'archive-placeholders':new Set(['stage','obsolete']),
};
function driftBeyond(kind:RecordRepairKind,before:ClimbingRecord,after:ClimbingRecord):string[]{
  const keys=new Set([...Object.keys(before),...Object.keys(after)]);keys.delete('revision');
  return [...keys].filter(key=>!ALLOWED[kind].has(key)&&canonicalValue((before as Record<string,unknown>)[key])!==canonicalValue((after as Record<string,unknown>)[key])).sort();
}
const sorted=(entries:RecordRepairEntry[])=>entries.sort((a,b)=>a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id));

/** The English placeholder the owner and Rockingest's assembler wrote for "no name stated" (`claim.name??'Approach'`). No
 * guide prints it, so the honest value is '' (plan docs/approach-placeholder-names.md, e7's default 2026-11-20). Readers
 * accept an unnamed approach or segment from core 2.8.2. Only producer-named records: a person's name is never touched. */
export const APPROACH_PLACEHOLDERS:Readonly<Record<string,string>>={APPROACH:'Approach',PATH_SEGMENT:'Approach segment'};
export function planPlaceholderNames(states:ReadonlyMap<string,RecordState>,personTouched:ReadonlySet<string>):RecordRepairPlan{
  const changed=new Map<string,RecordState>(),entries:RecordRepairEntry[]=[];
  const excluded={personCorrection:0,createdByHuman:0,personMutation:0,otherSourceName:0,drift:0};
  for(const [id,state] of states){
    const placeholder=APPROACH_PLACEHOLDERS[state.record.kind];if(!placeholder||state.record.name!==placeholder)continue;
    if(Object.hasOwn(state.corrections,'name')){excluded.personCorrection++;continue;}
    if(state.createdByHuman){excluded.createdByHuman++;continue;}
    if(personTouched.has(id)){excluded.personMutation++;continue;}
    if(state.contributions.some(c=>c.fields.name!==placeholder&&c.fields.name!=='')){excluded.otherSourceName++;continue;}
    const rewritten=state.contributions.filter(c=>c.fields.name===placeholder);
    const next:RecordState={...state,contributions:state.contributions.map(c=>c.fields.name===placeholder?{...c,fields:{...c.fields,name:''}}:c)};
    const record=resolveRecordState(next);
    if(record.name!==''||driftBeyond('approach-placeholder-names',state.record,record).length){excluded.drift++;continue;}
    changed.set(id,{...next,record:{...record,revision:state.record.revision+1}});
    entries.push({id,kind:state.record.kind,stage:state.record.stage,name:state.record.name,
      detail:{contributions:rewritten.map(c=>({key:c.key.split(':',1)[0],withdrawn:c.withdrawn})),obsolete:Boolean(state.record.obsolete)}});
  }
  return {changed,entries:sorted(entries),excluded};
}

/** Routes and pitches stated with the guide's project marker (user 2026-11-10 "introduce a Proj grade", routes 2026-11-20)
 * resolved to no grade before 2.8.3; re-resolving gives them "Proj" and keeps the printed source in the conversion. */
export function planProjectRoutes(states:ReadonlyMap<string,RecordState>):RecordRepairPlan{
  const changed=new Map<string,RecordState>(),entries:RecordRepairEntry[]=[];const excluded={notProject:0,drift:0};
  for(const [id,state] of states){
    const r=state.record,conversion=r.gradeConversion;
    if(!isRopedClimb(r.kind)||conversion?.status!=='UNRESOLVED'||!statesProject(conversion.source.value)||isProjectGrade(r.grade))continue;
    const record=resolveRecordState(state);
    if(!isProjectGrade(record.grade)){excluded.notProject++;continue;}
    const drift=driftBeyond('project-routes',r,record);if(drift.length){excluded.drift++;continue;}
    changed.set(id,{...state,record:{...record,revision:r.revision+1}});
    entries.push({id,kind:r.kind,stage:r.stage,name:r.name,detail:{printed:conversion.source.value,before:r.grade}});
  }
  return {changed,entries:sorted(entries),excluded};
}

/** Supervised archive of placeholder records (e7 2026-11-22, deciding in the user's stead on a2's evidence): containers the
 * owner's old source projection or the 2026-11-18 media sync invented ("Unassigned boulders", "Unnamed problem · sector / ·
 * area / · region") and the empty legacy husks they hold. An explicit, reviewed id list: every id must prove out (a live,
 * exact placeholder; no person created or changed it; only the retired pipeline's legacy keys carry it; archiving changes
 * nothing but its stage; nothing live outside the list references it), or nothing is planned. Reversible: the archive is a
 * stage correction with the record's previous stage kept (beforeArchiveStage), under an attributed decision. */
export const PLACEHOLDER_NAMES:Readonly<Record<string,readonly string[]>>={
  REGION:['Unnamed problem · sector · area · region'],AREA:['Unnamed problem · sector · area'],
  SECTOR:['Unassigned boulders','Unnamed problem · sector'],BOULDER:['Unnamed boulder'],PROBLEM:['Unnamed problem'],
};
const UUIDS=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu;
export function planArchivePlaceholders(states:ReadonlyMap<string,RecordState>,ids:readonly string[],personTouched:ReadonlySet<string>):RecordRepairPlan{
  const plan=new Set(ids),refusals:{id:string;reason:string}[]=[];
  if(!ids.length||plan.size!==ids.length)throw Error('archive-placeholders needs a list of distinct record ids');
  const changed=new Map<string,RecordState>(),entries:RecordRepairEntry[]=[];
  for(const id of [...plan].sort()){
    const state=states.get(id);if(!state){refusals.push({id,reason:'unknown record'});continue;}
    const r=state.record,stage=r.stage;
    if(stage==='ARCHIVED'){refusals.push({id,reason:'already archived'});continue;}
    if(!(PLACEHOLDER_NAMES[r.kind]??[]).includes(r.name)||(r.printedLabel??'')!==''){refusals.push({id,reason:`not a placeholder: ${r.kind} "${r.name}"`});continue;}
    if(state.createdByHuman||personTouched.has(id)){refusals.push({id,reason:'a person created or changed it'});continue;}
    if(state.contributions.some(c=>!c.withdrawn&&!isLegacyContribution(c.key))){refusals.push({id,reason:'a current producer delivery carries it'});continue;}
    const next:RecordState={...state,beforeArchiveStage:stage,corrections:{...state.corrections,stage:'ARCHIVED'}};
    const record=resolveRecordState(next),drift=driftBeyond('archive-placeholders',r,record);
    if(record.stage!=='ARCHIVED'||drift.length){refusals.push({id,reason:'archiving would change '+(drift.join(',')||'nothing')});continue;}
    changed.set(id,{...next,record:{...record,revision:r.revision+1}});
    entries.push({id,kind:r.kind,stage,name:r.name,detail:{parentId:r.parentId,
      keys:[...new Set(state.contributions.map(c=>c.key.split(':',1)[0]!))].sort(),corrections:Object.keys(state.corrections).sort()}});
  }
  // Nothing live outside the list may reference a listed record (its parent, a climb's ancestry, sectors, rocks, media).
  for(const [id,state] of states){
    if(plan.has(id)||state.record.stage==='ARCHIVED')continue;
    for(const ref of new Set(JSON.stringify(state).match(UUIDS)??[]))if(plan.has(ref))refusals.push({id:ref,reason:'referenced by live '+id});
  }
  if(refusals.length)throw Error('archive-placeholders refused '+refusals.length+': '+JSON.stringify(refusals.slice(0,40)));
  return {changed,entries:sorted(entries),excluded:{}};
}
export function planRecordRepair(kind:RecordRepairKind,states:ReadonlyMap<string,RecordState>,personTouched:ReadonlySet<string>,ids:readonly string[]=[]){
  return kind==='project-routes'?planProjectRoutes(states):kind==='archive-placeholders'?planArchivePlaceholders(states,ids,personTouched):
    planPlaceholderNames(states,personTouched);
}
