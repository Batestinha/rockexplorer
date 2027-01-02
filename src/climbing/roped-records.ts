import type {ClimbingRecord,RecordFields} from './model.js';
import {fieldVerification} from './unverified.js';
import {routePathReferences} from './roped-model.js';
import {frenchRouteRank} from './route-grades.js';
import type {RouteContext} from './explorer-browse.js';
import {sourceStatesMultipitch} from './record-information.js';

export function ropedReferences(record:Pick<Partial<RecordFields>,'route'|'climb'>):string[]{
  const r=record.route,c=record.climb;return [...new Set([...(r?[...r.pitchIds,...routePathReferences(r),...r.variantOfId?[r.variantOfId]:[]]:[]),
    ...[c?.sectorId,c?.areaId,c?.regionId,c?.rockId,c?.routeId].filter((id):id is string=>Boolean(id))])];
}
/** Projection never exposes a hidden pitch's identity, count or measurements.
 * An incomplete walk or descent is omitted as a whole, not rendered as a route. */
export function projectRopedRecord(record:ClimbingRecord,readable:ReadonlySet<string>):ClimbingRecord{
  const r=record.route;if(!r)return record;
  const pitchIds=r.pitchIds.filter(id=>readable.has(id)),complete=pitchIds.length===r.pitchIds.length;
  return {...record,route:{...r,pitchIds,pitchSequenceComplete:r.pitchSequenceComplete&&complete,
    statedPitchCount:complete?r.statedPitchCount:null,variantOfId:r.variantOfId&&readable.has(r.variantOfId)?r.variantOfId:null,
    startSegmentIds:r.startSegmentIds.every(id=>readable.has(id))?r.startSegmentIds:[],
    descents:r.descents.filter(d=>d.steps.every(s=>s.kind==='RAPPEL'||s.segmentIds.every(id=>readable.has(id))))}};
}
export function noUnconditionalGrade(record:ClimbingRecord|undefined){
  return record?.information?.gradeApplications?.[0]?.unconditional===null;
}
export function routeContext(record:ClimbingRecord):RouteContext|undefined{
  if(record.kind!=='ROUTE'&&record.kind!=='PITCH')return;
  const info=record.information,application=info?.gradeApplications?.[0],discipline=info?.disciplines?.[0]?.kind;
  const classifications=info?.classifications?.map(c=>c.text)??[];
  if(!application&&!discipline&&!classifications.length)return;
  return {...(discipline?{discipline}:{}),classifications,noUnconditionalGrade:noUnconditionalGrade(record),
    options:application?.options.map(o=>({condition:o.condition,...(o.grade==='BASELINE'?application.baseline!:o.grade),
      basis:o.grade==='BASELINE'?'BASELINE' as const:'EXACT' as const}))??[]};
}
export function routeSummary(record:ClimbingRecord,lookup:(id:string)=>ClimbingRecord|undefined){
  const route=record.route,pitches=route?.pitchIds.flatMap(id=>{const p=lookup(id);return p?.kind==='PITCH'&&p.stage!=='ARCHIVED'?[p]:[]})??[];
  // An incomplete factual listing may have neither a count nor any identified pitches.
  // Empty sequences on historical imports retain their existing interpretation.
  const explicit=record.sources.some(s=>s.kind==='PUBLIC_FACTS');
  const singlePitch=(!explicit||route?.pitchSequenceComplete===true&&route.statedPitchCount===1)&&!route?.pitchIds.length&&
    (route?.statedPitchCount===1||route?.statedPitchCount==null&&!sourceStatesMultipitch(record.information));
  const complete=singlePitch||Boolean(route?.pitchSequenceComplete&&pitches.length===route.pitchIds.length&&pitches.length);
  // A route aggregate has no provenance field for a pitch's uncertainty. Only definitive
  // pitch values can supply a value when the route makes no corresponding statement.
  const lengths=pitches.map(p=>fieldVerification(p,'roped','lengthMetres')?null:p.roped?.lengthMetres??null);
  const grades=pitches.map(p=>noUnconditionalGrade(p)||fieldVerification(p,'grade')?null:p.grade);
  const derivedLength=complete&&lengths.length>0&&lengths.every((l):l is number=>l!==null)?lengths.reduce((s,l)=>s+l,0):null;
  let derivedGrade:ClimbingRecord['grade']=null;
  if(route?.variantStatus!=='PROJECT'&&!record.information?.gradeApplications&&complete&&grades.length>0&&grades.every(g=>g?.system==='French'&&frenchRouteRank(g.value)!==undefined)){
    const values=grades.map(g=>g!.value.split('/'));
    const highest=(v:string[])=>v.sort((a,b)=>frenchRouteRank(b)!-frenchRouteRank(a)!)[0]!;
    const low=highest(values.map(v=>v[0]!)),high=highest(values.map(v=>v.at(-1)!));
    derivedGrade={system:'French',value:low===high?low:low+'/'+high};
  }
  return {pitches,complete,pitchCount:singlePitch?1:complete?pitches.length:route?.statedPitchCount??null,
    grade:noUnconditionalGrade(record)?null:record.ratings?.grade.everEstablished?record.grade:record.grade??derivedGrade,gradeDerived:!record.ratings?.grade.everEstablished&&record.grade===null&&derivedGrade!==null,
    lengthMetres:record.roped?.lengthMetres??derivedLength,lengthDerived:record.roped?.lengthMetres==null&&derivedLength!==null};
}
