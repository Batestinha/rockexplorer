import {z} from 'zod';
import type {RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalHash} from './canonical-hash.js';

const sha=z.string().regex(/^[a-f0-9]{64}$/u);
const id=z.string().uuid();
const text=z.string().min(1).max(500);
export const GuideProof=z.object({
  rock:id,sector:id,climb:id,src:id,subj:id,doc:id,source:sha,run:sha,job:sha,fact:sha,
  readings:z.tuple([sha,sha]),page:z.string().regex(/^[1-9]\d{0,4}$/u),
  path:z.array(text).min(2).max(32),b:text,s:text,n:text,label:text,grade:text
}).strict();
export type GuideProof=z.infer<typeof GuideProof>;
export const GuideProofs=z.array(GuideProof).max(4096);
type Graph=ReadonlyMap<string,RecordState>;

/** A re-read confirms the identity of the rock, never a particular location,
 * a retired climb, or a proposed change to an edited field. The reader matches
 * two page readings. The owner checks the cited legacy contribution again. */
function eligible(states:Graph,p:GuideProof){
  const b=states.get(p.rock),s=states.get(p.sector),c=states.get(p.climb);
  if(!b||!s||!c||b.record.kind!=='BOULDER'||s.record.kind!=='SECTOR'||c.record.kind!=='PROBLEM'||
    b.record.parentId!==p.sector||b.record.name!==p.b||s.record.name!==p.s||
    c.record.stage!=='ARCHIVED'||c.record.parentId!==p.rock||c.record.name!==p.n||
    c.record.printedLabel!==p.label||c.createdByHuman)return false;
  for(const node of [b,s]){
    if(node.createdByHuman||node.reviewHold||node.pendingCompletion||node.record.stage==='ARCHIVED'||
      node.record.review==='PENDING'||node.record.obsolete?.reason==='PRODUCER_UPDATE'||
      !node.record.sources.some(r=>r.sourceId===p.src))return false;
  }
  if(!b.contributions.some(r=>!r.withdrawn&&r.key.startsWith('climbing_ingest:'+p.src+':')))return false;
  return c.contributions.some(r=>r.key==='climbing_ingest:'+p.src+':'+p.subj&&
    r.fields.parentId===p.rock&&r.fields.name===p.n&&r.fields.printedLabel===p.label&&
    r.fields.grade?.value===p.grade);
}

export function confirmedGuidePlaces(states:Graph,evidence:GuideProof[]){
  const ids=new Set<string>();
  for(const p of evidence)if(eligible(states,p)){
    ids.add(p.rock);
    ids.add(p.sector);
  }
  return ids;
}

/** Record the precise supporting rows only for real changes. Historical
 * receipts are re-evaluated by the normal owner pass after edits and merges. */
export function reviewGuideChanges(states:Graph,proofs:GuideProof[],changed:ReadonlyMap<string,RecordState>){
  const support=proofs.filter(p=>(changed.has(p.rock)||changed.has(p.sector))&&eligible(states,p));
  const covered=confirmedGuidePlaces(states,support);
  const changes=[...changed].map(([id,next])=>{
    const before=states.get(id)!;
    if(!covered.has(id)||before.record.obsolete?.reason!=='LEGACY_PIPELINE'||next.record.obsolete||
       next.record.revision!==before.record.revision+1)throw Error('Unexpected change in guide recheck');
    const {obsolete:_mark,revision,...fields}=before.record;
    if(canonicalHash(next.record)!==canonicalHash({...fields,revision:revision+1})||
      canonicalHash(before.corrections)!==canonicalHash(next.corrections)||
      canonicalHash(before.contributions)!==canonicalHash(next.contributions))throw Error('Changed owner fields');
    return [id,revision];
  }).sort();
  return {support,sha256:canonicalHash({support,changes})};
}
