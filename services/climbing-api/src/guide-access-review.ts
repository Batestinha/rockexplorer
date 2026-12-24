import {z} from 'zod';
import type {RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalHash} from './canonical-hash.js';

type Graph=ReadonlyMap<string,RecordState>;
const sha=z.string().regex(/^[0-9a-f]{64}$/u);
const uid=z.string().uuid();
export const ACCESS_REVIEW_ACTOR='service:rockexplorer:guide-access-recheck';
export const ACCESS_REVIEW_OPERATION='REVIEW_GUIDE_ACCESS_V1';
export const AccessPages=z.array(z.object({
  source:sha,page:z.number().int().positive(),job:sha,readings:z.tuple([sha,sha]),extract:sha
}).strict()).min(1).max(12);
const Reviews=z.array(z.object({
  id:uid,src:uid,subject:uid,pages:AccessPages,binding:sha
}).strict()).min(1).max(150);

function available(s:RecordState|undefined):s is RecordState{
  return !!s&&!s.reviewHold&&!s.pendingCompletion&&!s.pendingCorrections&&!s.pendingUpdate&&
    s.record.stage!=='ARCHIVED'&&s.record.visibility==='PUBLIC'&&s.record.review!=='PENDING'&&
    s.record.obsolete?.reason!=='PRODUCER_UPDATE';
}

/** A private editorial check of printed access notes or a printed parking point.
 * Bind the original subject and evidence, the reviewed fields and the resolved
 * context. Never vouch for a path, a parking permission or an adjacent record. */
export function accessBinding(graph:Graph,id:string,src:string,subject:string,pages:z.infer<typeof AccessPages>){
  const node=graph.get(id);
  if(!available(node)||node.createdByHuman)return null;
  const r=node.record,active=node.contributions.filter(c=>!c.withdrawn);
  const c=active[0];
  if(!c||active.length!==1||r.sources.length!==1||r.sources[0]?.sourceId!==src||r.sources[0].subjectId!==subject||
    !c.fields.sources.some(ref=>ref.sourceId===src&&ref.subjectId===subject)||
    r.line||r.segmentIds.length||!r.parentId)return null;
  const area=graph.get(r.parentId);
  // The area's pending prose and media are outside this review. A proposed
  // identity change still blocks the binding, as does a hold on the area.
  if(!area||area.record.kind!=='AREA'||area.pendingCorrections)return null;
  const {pendingUpdate,...published}=area;
  if(!available(published))return null;
  if(pendingUpdate){
    const proposal=pendingUpdate.contribution.fields;
    if(proposal.kind!=='AREA'||proposal.name!==area.record.name||proposal.parentId!==area.record.parentId||
      proposal.stage==='ARCHIVED')return null;
  }
  const context:unknown[]=[[area.record.id,area.record.name,area.record.parentId]];
  const sectors=r.kind==='PARKING'?r.sectorIds:r.sectorId?[r.sectorId]:[];
  if(!sectors.length)return null;
  for(const key of sectors){
    const s=graph.get(key);
    if(!available(s)||s.record.kind!=='SECTOR'||s.record.parentId!==r.parentId||
      !s.record.sources.some(ref=>ref.sourceId===src))return null;
    context.push([key,s.record.name,s.record.sources,s.record.spatial]);
  }
  if(r.kind==='APPROACH'){
    if(!c.key.startsWith('source_access:')||!r.description.trim()||r.sourceAccess?.originalLine||
      r.sourceAccess?.lineOrigin||r.approachClassification||r.spatial.point||r.spatial.footprint)return null;
    if(r.parkingId){
      const parking=graph.get(r.parkingId);
      if(!available(parking)||parking.record.kind!=='PARKING'||parking.record.parentId!==r.parentId||
        !r.sectorId||!parking.record.sectorIds.includes(r.sectorId))return null;
      const p=parking.record;
      context.push([p.id,p.name,p.description,p.spatial,p.sources]);
    }
  }else if(r.kind!=='PARKING'||!r.spatial.point||c.key!=='climbing_ingest:'+src+':'+subject||
    canonicalHash(c.fields.spatial)!==canonicalHash(r.spatial))return null;
  // Exclude the warning itself and independent routing refreshes.
  const {obsolete,revision,parkingRoad,approachPreference,...fields}=r;
  return canonicalHash({fields,context,pages,contribution:c,corrections:node.corrections});
}

/** Only the scoped operator writes this ledger, in the same transaction as
 * the reviewed changes. Invalid receipts confer no confirmation. */
export function confirmedGuideAccess(graph:Graph,request:unknown,digest:string){
  const result=new Set<string>();
  const parsed=z.object({operation:z.literal(ACCESS_REVIEW_OPERATION),reviews:Reviews}).safeParse(request);
  if(!parsed.success||canonicalHash(request)!==digest)return result;
  for(const p of parsed.data.reviews){
    if(accessBinding(graph,p.id,p.src,p.subject,p.pages)===p.binding)result.add(p.id);
  }
  return result;
}
