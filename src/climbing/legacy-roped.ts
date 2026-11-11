import type {RecordState} from './record-state.js';
import {ClimbingCommandBatchSchema,type ClimbingCommandBatch} from './record-state.js';
import {emptyRopedClimb,emptyRouteStructure} from './roped-model.js';
import type {StatedGrade} from './route-grades.js';
/** A review artifact, never an automatic data rewrite. Only explicit source
 * subject kinds qualify; grades, lengths and names cannot reclassify a climb. */
export function previewLegacyRopedRecords(states:readonly RecordState[],facts:readonly {canonicalId:string;subjectKind:string;revisionId:string}[]){
 const byId=new Map<string,typeof facts[number][]>();
 for(const fact of facts){const rows=byId.get(fact.canonicalId)??[];rows.push(fact);byId.set(fact.canonicalId,rows);}
 return states.filter(s=>s.record.kind==='PROBLEM').flatMap(state=>{
  const rows=byId.get(state.record.id)??[],kinds=[...new Set(rows.map(f=>f.subjectKind.toUpperCase()))];
  if(!kinds.some(k=>k==='ROUTE'||k==='PITCH'))return [];
  const proposedKind=kinds.length===1&&(kinds[0]==='ROUTE'||kinds[0]==='PITCH')?kinds[0]:null;
  return [{id:state.record.id,expectedRevision:state.record.revision,currentKind:'PROBLEM' as const,proposedKind,
   sourceRevisionIds:rows.map(f=>f.revisionId),requiresReview:proposedKind===null?'Conflicting source kinds':
    state.corrections.kind?'Existing human kind correction':'Confirm parent, raw grade system and pitch sequence',
   preserved:{aliases:true,history:true,sourceClaims:true,humanCorrections:true,communityReferences:true}}];
 });
}

/** A reviewed correction changes the existing identity through the ordinary
 * owner command boundary. The caller must supply the physical parent and raw
 * grade explicitly; a preview alone never authorizes reclassification. */
export function reviewedLegacyRopedBatch(states:readonly RecordState[],reviewed:readonly {
 id:string;expectedRevision:number;kind:'ROUTE'|'PITCH';parentId:string;grade:StatedGrade|null;
}[],mutationId:string):ClimbingCommandBatch{
 const byId=new Map(states.map(s=>[s.record.id,s]));
 return ClimbingCommandBatchSchema.parse({mutationId,reason:'Reviewed legacy roped classification',commands:reviewed.map(choice=>{
  const state=byId.get(choice.id);
  if(!state||state.record.kind!=='PROBLEM'||state.record.revision!==choice.expectedRevision)throw Error('Legacy review is stale');
  if(state.record.variantOfId||state.record.characteristics.some(c=>c.key!=='TIDE_DEPENDENT'))throw Error('Review bouldering-specific variants and characteristics before reclassification');
  return {operation:'EDIT',id:choice.id,edit:{expectedRevision:choice.expectedRevision,reset:[],patch:{
   kind:choice.kind,parentId:choice.parentId,grade:choice.grade,
   roped:emptyRopedClimb(),
   ...(choice.kind==='ROUTE'?{route:emptyRouteStructure()}:{pitch:{schemaVersion:1,startBelayId:null,endBelayId:null}}),
  }}};
 })});
}
