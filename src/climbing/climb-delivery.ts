import {z} from 'zod';
import {ClimbingRecordSchema,RecordFieldsSchema,RecordIdSchema,type ClimbingRecord} from './model.js';
import {isClimb} from './roped-model.js';
import type {ClimbElement} from './climb-details.js';
import type {RecordState} from './record-state.js';
import {ropedReferences} from './roped-records.js';

const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
const Uuid=z.string().uuid();
export const RockSuiteRecordSchema=z.object({id:RecordIdSchema,revision:z.number().int().positive().safe(),
  fields:RecordFieldsSchema,aliases:z.array(RecordIdSchema).max(4096),evidenceIds:z.array(RecordIdSchema).max(4096),
  replaces:z.array(z.object({key:RecordIdSchema,revision:z.number().int().positive().safe()}).strict()).max(256),
}).strict();
export const RetiredContextSchema=z.object({id:RecordIdSchema,key:RecordIdSchema,revision:z.number().int().positive().safe()}).strict();
/** Ownership is explicit in the contribution key, including the legacy namespaces. */
export function isClimbSourceContribution(key:string,sourceId:string,fields?:Pick<ClimbingRecord,'sources'>){
  return ['rocksuite:', 'climbing_ingest:', 'source_context:climbing_ingest:', 'source_topology:climbing_ingest:',
    'source_access:climbing_ingest:', 'source_whereabouts:climbing_ingest:'].some(prefix=>key.startsWith(prefix+sourceId+':'))||
    /^source_access:[a-f0-9]{64}$/u.test(key)&&Boolean(fields?.sources.length&&fields.sources.every(s=>s.sourceId===sourceId));
}
const replacementKey=(key:string,sourceId:string)=>isClimbSourceContribution(key,sourceId)||/^source_access:[a-f0-9]{64}$/u.test(key);
/** Source withdrawal preserves the ancestry supporting independent authored work. */
export function protectedClimbContext(states:ReadonlyMap<string,RecordState>,sourceId:string,released:readonly string[]){
  const protectedIds=new Set<string>(),releasing=new Set(released);
  for(const [id,state] of states){
    if(state.record.stage==='ARCHIVED'||releasing.has(id))continue;
    if(!state.createdByHuman&&!Object.keys(state.corrections).length&&!state.contributions.some(c=>!c.withdrawn&&!isClimbSourceContribution(c.key,sourceId,c.fields)))continue;
    const pending=[state.record.parentId,...ropedReferences(state.record)].filter((id):id is string=>Boolean(id));
    const seen=new Set<string>();
    while(pending.length){
      const target=pending.pop()!;if(seen.has(target))continue;seen.add(target);protectedIds.add(target);
      const record=states.get(target)?.record;
      if(record)pending.push(...[record.parentId,...ropedReferences(record)].filter((id):id is string=>Boolean(id)));
    }
  }
  return protectedIds;
}
export const ClimbAssemblySchema=z.object({id:Uuid,recipe:z.string().min(1).max(200),dependencySha256:Sha,
  completedAt:z.string().datetime({offset:true}),assessmentIds:z.array(Uuid).max(64),
}).strict();
/** References prove decisions; they contain no source observations to interpret. */
export const ClimbApprovalReferenceSchema=z.object({requestId:Uuid,authorizationId:Uuid,payloadSha256:Sha,
  actorId:Uuid,kind:z.enum(['HUMAN','SYSTEM']),
}).strict();
export function missingClimbElements(record:ClimbingRecord):ClimbElement[]{
  const details=record.climb;
  const photos=record.media.filter(m=>m.kind==='PHOTO'&&m.status==='READY'&&m.sha256);
  const line=details?.drawings.some(d=>photos.some(p=>p.id===d.photoId&&p.sha256===d.photoSha256))||record.media.some(m=>m.kind==='TOPO'&&m.status==='READY'&&m.presentation?.sha256===m.sha256&&m.presentation?.routes.some(r=>r.problemId===record.id)&&photos.some(p=>p.id===m.presentation!.photoId||p.assetId===m.presentation!.photoId));
  return [
    ...(!record.name?['name' as const]:[]),
    ...(!photos.length?['photograph' as const]:[]),
    ...(!line?['line' as const]:[]),
    ...(!record.spatial.point||!['PRECISE','APPROXIMATE'].includes(record.spatial.precision)?['location' as const]:[]),
    ...(!details?.sectorId?['sector' as const]:[]),...(!details?.areaId?['area' as const]:[]),...(!details?.regionId?['region' as const]:[]),
  ];
}
/** Minimum location is broader than a complete climb's measured/estimated point.
 * A sketch, containing boundary or cited whereabouts is enough; no location is not. */
export function hasClimbLocation(record:ClimbingRecord):boolean{
  return Boolean(record.climb?.locationHint||record.spatial.evidenceIds.length&&
    (record.spatial.footprint||record.spatial.point&&record.spatial.precision!=='UNKNOWN'));
}
export const RockSuiteClimbDeliverySchema=z.object({
  schemaVersion:z.literal(1),contract:z.literal('rocksuite.climb-delivery.v1'),
  idempotencyKey:Uuid,sourceId:Uuid,sourceDocumentId:Uuid,sourceSha256:Sha,
  climbId:RecordIdSchema,revision:z.number().int().positive().safe(),revisionId:Uuid,previousRevisionId:Uuid.nullable(),
  operation:z.enum(['UPSERT','WITHDRAW']),assembly:ClimbAssemblySchema,
  records:z.array(RockSuiteRecordSchema).min(1).max(256),
  approvals:z.array(ClimbApprovalReferenceSchema).max(500),
  withdrawal:z.object({kind:z.enum(['SOURCE_RETIRED','CLIMB_RETRACTED']),requestId:Uuid,actorId:Uuid,reason:z.string().min(1).max(2000)}).strict().optional(),
  sources:z.array(z.object({sourceDocumentId:Uuid,sha256:Sha}).strict()).min(1).max(256),
  /** Exact producer-owned context contributions to release. Independent work is never withdrawn. */
  releaseContextIds:z.array(RecordIdSchema).max(256),
  retireLegacyContext:z.array(RetiredContextSchema).max(256),
}).strict().superRefine((delivery,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(delivery.operation==='UPSERT'&&(!delivery.approvals.length||delivery.withdrawal)||delivery.operation==='WITHDRAW'&&!delivery.withdrawal)issue('A source withdrawal requires its own authorization');
  const records=new Map<string,ClimbingRecord>();
  for(const input of delivery.records){
    const parsed=ClimbingRecordSchema.safeParse({...input.fields,id:input.id,revision:input.revision});
    if(!parsed.success){issue('Invalid RockSuite Record: '+input.id);continue;}
    if(delivery.operation==='UPSERT'&&parsed.data.stage==='ARCHIVED')issue('An import requires active climb context');
    if(!parsed.data.sources.some(s=>s.sourceId===delivery.sourceId))issue('Each record must retain its source identity');
    if(records.has(input.id))issue('Duplicate RockSuite Record');records.set(input.id,parsed.data);
    if(new Set(input.replaces.map(r=>r.key)).size!==input.replaces.length||input.replaces.some(r=>!replacementKey(r.key,delivery.sourceId)||r.key==='rocksuite:'+delivery.sourceId+':'+input.id))
      issue('Only this source can replace its own previous contributions');
  }
  const climbs=[...records.values()].filter(r=>isClimb(r.kind)),climb=records.get(delivery.climbId);
  if(climbs.length!==1||!climb||!isClimb(climb.kind)||!climb.climb){issue('One identified RockSuite Climb is required');return;}
  const details=climb.climb;
  if(details.routeId&&climb.kind!=='PITCH')issue('Only a pitch has an owning route');
  if(climb.generated)issue('An invented name cannot identify a climb');
  if(delivery.operation==='UPSERT'&&!hasClimbLocation(climb))issue('A climb needs at least source-supported whereabouts');
  const evidenceIds=new Set(delivery.records.flatMap(r=>r.evidenceIds));
  if(delivery.operation==='UPSERT'&&[...climb.spatial.evidenceIds,...details.locationHint?.evidenceIds??[]].some(id=>!evidenceIds.has(id)))
    issue('Climb location must retain its supporting evidence');
  if(climb.parentId!==details.sectorId)issue('A climb is organised directly under its sector');
  if(delivery.revision===1?delivery.previousRevisionId!==null:delivery.previousRevisionId===null)issue('Invalid climb revision lineage');
  const expected=new Set<string>([climb.id]);
  for(const [id,kind,parent] of [[details.sectorId,'SECTOR',details.areaId],[details.areaId,'AREA',details.regionId],[details.regionId,'REGION',null]] as const){
    if(!id)continue;
    const context=records.get(id);expected.add(id);
    if(!context||context.kind!==kind||context.parentId!==parent)issue('The declared ancestry must be delivered intact');
  }
  if(!details.sectorId&&(details.areaId||details.regionId)||!details.areaId&&details.regionId)issue('Context must connect to its climb');
  if(details.rockId){
    const rock=records.get(details.rockId);expected.add(details.rockId);
    if(!rock||!['BOULDER','CLIFF'].includes(rock.kind)||rock.parentId!==details.sectorId)issue('The physical rock must share the climb sector');
  }
  // Access records can accompany this branch, but cannot start another branch.
  for(const r of records.values())if(r.kind==='PARKING'&&r.sectorIds.length&&r.sectorIds.every(id=>id===details.sectorId)||r.kind==='APPROACH'&&r.sectorId===details.sectorId&&details.sectorId){
    if(r.parentId!==details.areaId&&r.parentId!==details.regionId)issue('Access must belong to the delivered branch');
    expected.add(r.id);for(const id of r.segmentIds)expected.add(id);
  }
  if([...records.keys()].some(id=>!expected.has(id))||[...expected].some(id=>!records.has(id)))issue('Disconnected or missing supporting context');
  const missing=new Set(missingClimbElements(climb)),omitted=new Set(details.omissions.map(o=>o.element));
  if(omitted.size!==details.omissions.length||missing.size!==omitted.size||[...missing].some(element=>!omitted.has(element)))
    issue('Every genuinely missing element requires exactly one omission assessment');
  for(const record of records.values())if(record.parentId===null&&['SECTOR','AREA','BOULDER','CLIFF'].includes(record.kind)){
    const element=record.kind==='SECTOR'?'area':record.kind==='AREA'?'region':'sector';
    if(!record.parentOmission||record.parentOmission.element!==element||!details.omissions.some(o=>JSON.stringify(o)===JSON.stringify(record.parentOmission)))issue('Unknown context parents require the same established omission');
  }
  for(const omission of details.omissions)if(!delivery.assembly.assessmentIds.includes(omission.assessmentId)||
    !delivery.sources.some(s=>s.sourceDocumentId===omission.sourceDocumentId&&s.sha256===omission.sourceSha256))issue('Omissions require retained source assessments');
  for(const drawing of details.drawings)if(!climb.media.some(m=>['PHOTO','TOPO'].includes(m.kind)&&m.status==='READY'&&m.id===drawing.photoId&&m.sha256===drawing.photoSha256))
    issue('Every drawn line must identify its exact available photograph');
  for(const record of records.values())for(const media of record.media)if(media.status!=='READY'||!media.sha256||media.provider!=='CATALOG'||!media.byteSize||media.mimeType!=='image/jpeg')issue('Promised media must already be available');
  if(!delivery.sources.some(s=>s.sourceDocumentId===delivery.sourceDocumentId&&s.sha256===delivery.sourceSha256))issue('The source version must be retained');
  if(new Set(delivery.releaseContextIds).size!==delivery.releaseContextIds.length||delivery.releaseContextIds.includes(climb.id)||
    delivery.operation==='UPSERT'&&delivery.releaseContextIds.some(id=>records.has(id)))issue('Invalid context withdrawal');
  if(new Set(delivery.retireLegacyContext.map(r=>r.id+'\0'+r.key)).size!==delivery.retireLegacyContext.length||
    delivery.retireLegacyContext.some(r=>records.has(r.id)||r.key.startsWith('rocksuite:')||!replacementKey(r.key,delivery.sourceId)))
    issue('Legacy context retirement must explicitly identify this source contribution');
});
export type RockSuiteClimbDelivery=z.infer<typeof RockSuiteClimbDeliverySchema>;
export const RockSuiteClimbReceiptSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.climb-receipt.v1'),
  id:Uuid,idempotencyKey:Uuid,payloadSha256:Sha,climbId:RecordIdSchema,revisionId:Uuid,revision:z.number().int().positive().safe(),
  operation:z.enum(['UPSERT','WITHDRAW']),complete:z.boolean(),receivedAt:z.string().datetime({offset:true}),through:z.string().regex(/^\d+$/u),
}).strict();
export const RockSuiteClimbSealSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.climb-seal.v1'),
  idempotencyKey:Uuid,payloadSha256:Sha,assemblyId:Uuid,dependencySha256:Sha,
  generatedAt:z.string().datetime({offset:true}),expiresAt:z.string().datetime({offset:true}),evidenceSha256:Sha,
}).strict();
