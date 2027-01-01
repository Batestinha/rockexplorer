import {z} from 'zod';
import type {RecordState} from './record-state.js';
import {canonicalValue} from './canonical-value.js';
import {VariantStatusSchema} from './roped-model.js';

const id=z.string().uuid(),digest=z.string().regex(/^[a-f0-9]{64}$/u);
const reference=z.object({id,revision:z.number().int().safe().nonnegative()}).strict();
export const GuideVariantSchema=z.object({
  base:reference.extend({subjectId:id}),parent:reference,subjectId:id,sourceId:id,
  original:digest,capture:z.string().url().nullable(),faceEvidence:digest,status:VariantStatusSchema,
}).strict();

function check(ok:unknown,message:string):asserts ok {if(!ok)throw Error(message);}

// Both service operations check the same before graph. A face assessment
// records the resident's decision even where the cliff is still unlocated.
export function checkGuideVariant(graph:ReadonlyMap<string,RecordState>,target:string,input:unknown,
  guide:string,original:string,assessment:string,created:ReadonlySet<string>=new Set()){
  const v=GuideVariantSchema.parse(input);
  check(v.original===original&&new Set([original,assessment,v.faceEvidence]).size===3,
    'Bind the original, listing and same-face assessment independently');
  function active(key:string,revision?:number){
    const state=graph.get(key),r=state?.record;
    check(state&&r&&r.id===key&&(revision===undefined||revision===(created.has(key)?0:r.revision)),
      'Missing or stale variant dependency');
    check(!state.reviewHold&&!state.pendingUpdate&&!state.pendingCorrections&&!state.pendingCompletion&&
      !state.routeHistory&&!r.obsolete&&r.visibility==='PUBLIC'&&(!r.review||r.review==='ACCEPTED')&&
      ['DEVELOPMENT_ADVANCED','DEVELOPMENT_STARTED','SCOUTED'].includes(r.stage),'Inactive or protected variant dependency');
    return state;
  }
  const parent=active(v.parent.id,v.parent.revision).record;
  check(['CLIFF','SECTOR'].includes(parent.kind),'Variant needs a cliff or sector');
  function route(key:string,subjectId:string,revision?:number){
    const state=active(key,revision),r=state.record;
    check(r.kind==='ROUTE'&&!r.sourceResolution?.unresolved.length&&!r.generated&&!state.createdByHuman&&!state.confirmations?.length&&
      !state.beforeArchiveStage&&!state.priorEditions?.length&&!state.producerMarks?.length&&
      !['parentId','climb','sources','route','printedLabel','name'].some(k=>Object.hasOwn(state.corrections,k)),
      'Protected route identity or relationship');
    const claims=state.contributions.filter(c=>!c.withdrawn),claim=claims[0];
    check(claim&&claims.length===1&&!claim.unverified&&!claim.markedReview&&!claim.assertedFields&&
      (claim.key==='guide_index:'+key||claim.key==='rocksuite:'+v.sourceId+':'+key)&&claim.claimIds.length,
      'Expected one active source-bound route');
    const f=claim.fields,s=r.sources[0];
    check(s&&r.sources.length===1&&s.subjectId===subjectId&&s.sourceId===v.sourceId&&
      (s.guide??s.title)===guide&&canonicalValue(r.sources)===canonicalValue(f.sources)&&
      (v.capture?s.kind==='web'&&s.url===v.capture&&new URL(v.capture).protocol==='https:':
        s.kind==='file'&&!s.url&&(created.has(key)||claim.claimIds.includes(original))),
      'Wrong route source, subject or original');
    const c=r.climb;
    check(c&&!c.routeId&&f.kind===r.kind&&f.name===r.name&&(f.printedLabel??null)===(r.printedLabel??null)&&r.parentId===parent.id&&f.parentId===r.parentId&&
      canonicalValue(f.climb)===canonicalValue(c)&&canonicalValue(f.route)===canonicalValue(r.route)&&
      (parent.kind==='CLIFF'?c.ownership==='ROCK'&&c.rockId===parent.id&&c.sectorId===parent.parentId:
        c.ownership==='SECTOR'&&!c.rockId&&c.sectorId===parent.id),'Route outside the assessed face');
    return {r,c};
  }
  check(target!==v.base.id&&v.base.subjectId!==v.subjectId,'A variant needs a distinct route and source subject');
  const alt=route(target,v.subjectId),base=route(v.base.id,v.base.subjectId,v.base.revision);
  check(!base.r.route?.variantOfId,'A variant cannot be a base');
  check(alt.c.sectorId&&alt.c.areaId&&alt.c.regionId&&alt.c.sectorId===base.c.sectorId&&alt.c.areaId===base.c.areaId&&alt.c.regionId===base.c.regionId&&
    active(alt.c.sectorId).record.parentId===alt.c.areaId&&active(alt.c.areaId).record.parentId===alt.c.regionId&&
    active(alt.c.regionId).record.parentId===null,'Disconnected route ancestry');
  const mark=alt.r.printedLabel;
  check(mark&&mark.trim()===mark&&!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(mark),'Supply the alternate’s own printed mark');
  const norm=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/[’′]/gu,"'");
  for(const {record:r} of graph.values()){
    if(r.kind!=='ROUTE'||r.id===target||r.stage==='ARCHIVED')continue;
    check(r.route?.variantOfId!==target,'A base with variants cannot become a variant');
    check(r.parentId!==parent.id||!r.printedLabel||norm(mark)!==norm(r.printedLabel),'Duplicate variant mark');
  }
  return v;
}
