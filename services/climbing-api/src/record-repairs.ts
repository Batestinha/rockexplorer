import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import type {ClimbingRecord} from '../../../dist/climbing/model.js';
import {isRopedClimb} from '../../../dist/climbing/roped-model.js';
import {isProjectGrade,statesProject} from '../../../dist/climbing/grade-normalize.js';

/** One-off owner repairs (a2, 2026-11-20). Each plans from the stored graph, changes only what it names and re-resolves the
 * record through core, so the result is what a delivery would produce. A record whose re-resolution would change anything
 * else is left alone and reported: a repair never carries unrelated drift. */
export type RecordRepairKind='approach-placeholder-names'|'project-routes';
export type RecordRepairEntry={id:string;kind:string;stage:string;name:string;detail:Record<string,unknown>};
export type RecordRepairPlan={changed:Map<string,RecordState>;entries:RecordRepairEntry[];excluded:Record<string,number>};

/** The fields each repair may change; the revision always moves. */
const ALLOWED:Record<RecordRepairKind,ReadonlySet<string>>={
  'approach-placeholder-names':new Set(['name']),
  'project-routes':new Set(['grade','gradeConversion','ratings']),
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
export function planRecordRepair(kind:RecordRepairKind,states:ReadonlyMap<string,RecordState>,personTouched:ReadonlySet<string>){
  return kind==='project-routes'?planProjectRoutes(states):planPlaceholderNames(states,personTouched);
}
