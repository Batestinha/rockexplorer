import type {RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalValue,replaceRecordReferences} from '../../../dist/climbing/record-state.js';

/** merge-archived (r2111, e7 2026-11-22, Cabo's Cascata): one supervised identity merge of an ARCHIVED record into another
 * ARCHIVED record of the same kind, when a source's readings of one place were delivered as two records that were both
 * withdrawn. The producer adopts "the one archived record" holding its readings and refuses two (context_identity_unresolved),
 * so the merge leaves one; the next delivery under that identity revives it through the owner's normal projection, with the
 * source's own name, parent and position. Nothing here revives, renames or re-parents: both stay archived, no correction is
 * written on the target (a service-set stage or parent would read as a person's edit), and the merge is the owner's own
 * (identity_merges, reversible).
 * All or nothing. Refused when: either is missing, live, created by a person or still carried by a source; the kinds differ;
 * either holds a person's correction; or any LIVE record references the source (a live child or link would move silently). */
const OWNER_WRITTEN=new Set(['visibility','ratings','sourceResolution','obsolete','verification']);
export type MergeArchivedSide={id:string;name:string;kind:string;revision:number;stage:string;parentId:string|null;
  aliases:string[];contributions:string[];photos:number};
export type MergeArchivedPlan={source:MergeArchivedSide;target:MergeArchivedSide;aliasesAfter:string[];
  references:{id:string;kind:string;name:string;stage:string;revision:number}[]};
const personCorrections=(state:RecordState)=>Object.keys(state.corrections).filter(key=>!OWNER_WRITTEN.has(key)).sort();
const photosOf=(state:RecordState)=>new Set((state.providerMedia??[]).flatMap(snapshot=>snapshot.media.map(m=>m.id))).size;
export function planMergeArchived(states:ReadonlyMap<string,RecordState>,aliases:ReadonlyMap<string,string>,sourceId:string,targetId:string):
  {plan:MergeArchivedPlan|null;refusals:string[]}{
  const refusals:string[]=[],source=states.get(sourceId),target=states.get(targetId);
  if(sourceId===targetId)refusals.push('source and target are the same record');
  if(!source)refusals.push('source '+sourceId+' not found');
  if(!target)refusals.push('target '+targetId+' not found');
  if(!source||!target||refusals.length)return {plan:null,refusals};
  for(const [role,state] of [['source',source],['target',target]] as const){
    if(state.record.stage!=='ARCHIVED')refusals.push(`${role} is ${state.record.stage}, not ARCHIVED (a live target is archived-twins' work)`);
    if(state.createdByHuman)refusals.push(role+' was created by a person');
    const carried=state.contributions.filter(c=>!c.withdrawn).map(c=>c.key);
    if(carried.length)refusals.push(`${role} is still carried by a source: ${carried.join(', ')}`);
    const corrected=personCorrections(state);
    if(corrected.length)refusals.push(`${role} holds a person's correction: ${corrected.join(', ')}`);
  }
  if(source.record.kind!==target.record.kind)refusals.push(`kinds differ: ${source.record.kind} → ${target.record.kind}`);
  const references:MergeArchivedPlan['references']=[];
  for(const [id,state] of states){
    if(id===sourceId||id===targetId)continue;
    if(canonicalValue(replaceRecordReferences(state,sourceId,targetId))===canonicalValue(state))continue;
    references.push({id,kind:state.record.kind,name:state.record.name,stage:state.record.stage,revision:state.record.revision});
    if(state.record.stage!=='ARCHIVED')refusals.push(`live ${state.record.kind} ${id} references the source`);
  }
  references.sort((a,b)=>a.id.localeCompare(b.id));
  const aliasesOf=(id:string)=>[...aliases].filter(([,recordId])=>recordId===id).map(([alias])=>alias).sort();
  const side=(state:RecordState):MergeArchivedSide=>({id:state.record.id,name:state.record.name,kind:state.record.kind,
    revision:state.record.revision,stage:state.record.stage,parentId:state.record.parentId,aliases:aliasesOf(state.record.id),
    contributions:state.contributions.map(c=>c.key+(c.withdrawn?' (withdrawn)':'')).sort(),photos:photosOf(state)});
  const plan={source:side(source),target:side(target),references,aliasesAfter:[...aliasesOf(sourceId),...aliasesOf(targetId)].sort()};
  // A refused plan is still shown (the preview says what it saw); nothing writes while any refusal stands.
  return {plan,refusals};
}
