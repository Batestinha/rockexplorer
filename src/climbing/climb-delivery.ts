import {hasEstimatedSection} from './access-presentation.js';
import {characteristicReferences} from './characteristics.js';
import {z} from 'zod';
import {PendingSourceAssessmentSchema} from './ingestion-preparation.js';
import {remainingClimbProcessing} from './published-media.js';
import {PublicationDateSchema} from './source-resolution.js';
import {ClimbingRecordSchema,RecordFieldsSchema,RecordIdSchema,type ClimbingRecord} from './model.js';
import {isClimb} from './roped-model.js';
import type {ClimbElement} from './climb-details.js';
import type {RecordState} from './record-state.js';
import {ropedReferences} from './roped-records.js';
import {pointReachesSector} from '../map/approach-clip.js';
import {assertImportedBoundaries} from './imported-boundaries.js';
import {approachLength,joinApproachCoordinates,type ApproachSection} from './approach-network.js';
import {UnverifiedReadingsSchema,isCliffPlacementMark,pathKey,statesPath,unverifiedPathIssue} from './unverified.js';
import {servesParkingOnly} from './shared-parking.js';
import {PASSAGE_WALK_METRES} from './approach-passages.js';
import {nearestOnLine} from './approach-snap.js';

const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
const Uuid=z.string().uuid();
/** Current delivery rules. Version 5 accepts complete climbs only (user decision 2026-11-18): every piece of
 * Rockingest work is finished, a genuine source gap needs a verified omission, and approach geometry carries
 * Valhalla comparisons. Earlier versions remain decodable history. */
/** Rules 6 (approach derivations, 2026-11-19): the owner computes every approach's distance, steepness, exposure and each
 * sector's preferred approach. A producer no longer ranks approaches; its classification is optional and counts only as
 * source-stated claims; a sector may state that its source gives no approach (approachNotStated). The owner accepts
 * rules 5 too while the producer moves over: rules 6 only relaxes rules 5, so a rules-5 delivery meets it. */
/** Rules 7 (2.11.0; user 2026-11-21, Altos Picos): a ROUTED connector may carry route stubs, the off-network remainder
 * at either end ([stub] + mapped path + [stub]); rules 7 only relaxes rules 6. */
// Rules 8 (2026-12-05): only the cited pending-line and conservative marked-placement exceptions below.
/** Rules 9: source assessments may be explicitly pending over a complete named-sector inventory. */
export const CLIMB_RULES_VERSION=10;
export const ACCEPTED_CLIMB_RULES:readonly number[]=[5,6,7,8,9,10];
export const ClimbDeliveryCapabilitiesSchema=z.object({
  contract:z.literal('rocksuite.climb-delivery-capabilities.v1'),rulesVersion:z.union([z.literal(8),z.literal(9),z.literal(CLIMB_RULES_VERSION)]),
  pendingSourceLines:z.boolean(),markedCliffPlacement:z.boolean(),markedPublicReview:z.boolean(),
  pendingSourceAssessments:z.boolean().optional(),guideOccurrences:z.boolean().optional(),
}).strict();
export type ClimbDeliveryCapabilities=z.infer<typeof ClimbDeliveryCapabilitiesSchema>;
export const RockSuiteRecordSchema=z.object({id:RecordIdSchema,revision:z.number().int().positive().safe(),
  fields:RecordFieldsSchema,aliases:z.array(RecordIdSchema).max(4096),evidenceIds:z.array(RecordIdSchema).max(4096),
  publicationDate:PublicationDateSchema.nullable().optional(),
  assertedFields:z.array(RecordFieldsSchema.keyof()).max(100).optional(),
  /** The fields this record delivers as unverified readings (docs/rocksuite-unverified-readings.md). */
  unverified:UnverifiedReadingsSchema.optional(),
  referenceRevision:z.number().int().positive().safe().optional(),
  replaces:z.array(z.object({key:RecordIdSchema,revision:z.number().int().positive().safe()}).strict()).max(256),
}).strict();
export const RetiredContextSchema=z.object({id:RecordIdSchema,key:RecordIdSchema,revision:z.number().int().positive().safe()}).strict();
/** Ownership is explicit in the contribution key, including the legacy namespaces. */
export function isClimbSourceContribution(key:string,sourceId:string,fields?:Pick<ClimbingRecord,'sources'>){
  return ['rocksuite:', 'climbing_ingest:', 'source_context:climbing_ingest:', 'source_topology:climbing_ingest:',
    'source_access:climbing_ingest:', 'source_whereabouts:climbing_ingest:',
    'source_context:','source_topology:','source_whereabouts:'].some(prefix=>key.startsWith(prefix+sourceId+':'))||
    /^source_access:[a-f0-9]{64}$/u.test(key)&&Boolean(fields?.sources.length&&fields.sources.every(s=>s.sourceId===sourceId));
}
const replacementKey=(key:string,sourceId:string)=>isClimbSourceContribution(key,sourceId)||/^source_access:[a-f0-9]{64}$/u.test(key);
/** Source withdrawal preserves the ancestry supporting independent authored work. */
export function protectedClimbContext(states:ReadonlyMap<string,RecordState>,sourceId:string,released:readonly string[]){
  const protectedIds=new Set<string>(),releasing=new Set(released);
  for(const [id,state] of states){
    if(state.record.stage==='ARCHIVED'||releasing.has(id))continue;
    if(!state.createdByHuman&&!Object.keys(state.corrections).length&&!state.contributions.some(c=>!c.withdrawn&&!isClimbSourceContribution(c.key,sourceId,c.fields)))continue;
    const pending=[state.record.parentId,...ropedReferences(state.record),...characteristicReferences(state.record)].filter((id):id is string=>Boolean(id));
    const seen=new Set<string>();
    while(pending.length){
      const target=pending.pop()!;if(seen.has(target))continue;seen.add(target);protectedIds.add(target);
      const record=states.get(target)?.record;
      if(record)pending.push(...[record.parentId,...ropedReferences(record),...characteristicReferences(record)].filter((id):id is string=>Boolean(id)));
    }
  }
  return protectedIds;
}
export const ClimbAssemblySchema=z.object({id:Uuid,recipe:z.string().min(1).max(200),dependencySha256:Sha,
  rulesVersion:z.union([z.literal(2),z.literal(3),z.literal(4),z.literal(5),z.literal(6),z.literal(7),z.literal(8),z.literal(9),z.literal(10)]).optional(),
  completedAt:z.string().datetime({offset:true}),assessmentIds:z.array(Uuid).max(4096),
  /** REQUIRED: this delivery still needs a person, so the owner stores it pending in Rockdev.
   * SETTLED or absent: machine-clean, stored accepted and public. Old producers omit it and stay public. */
  humanReview:z.enum(['REQUIRED','SETTLED']).optional(),
  /** Explicit opt-in; legacy REQUIRED still withholds the delivery. */
  publication:z.literal('MARKED_PENDING').optional(),
}).strict();
/** References prove decisions; they contain no source observations to interpret. */
export const ClimbApprovalReferenceSchema=z.object({requestId:Uuid,authorizationId:Uuid,payloadSha256:Sha,
  actorId:Uuid,kind:z.enum(['HUMAN','SYSTEM']),
}).strict();
export function missingClimbElements(record:ClimbingRecord):ClimbElement[]{
  const details=record.climb;
  const photos=record.media.filter(m=>m.kind==='PHOTO'&&!m.documentaryPhoto&&m.status==='READY'&&m.sha256);
  const line=details?.drawings.some(d=>photos.some(p=>p.id===d.photoId&&p.sha256===d.photoSha256))||record.media.some(m=>m.kind==='TOPO'&&m.status==='READY'&&m.presentation?.sha256===m.sha256&&m.presentation?.routes.some(r=>r.problemId===record.id&&r.labelDrawn)&&photos.some(p=>p.id===m.presentation!.photoId||p.assetId===m.presentation!.photoId));
  return [
    ...(!record.name?['name' as const]:[]),
    ...(!photos.length?['photograph' as const]:[]),
    ...(!line?['line' as const]:[]),
    ...(!record.spatial.point||!['PRECISE','APPROXIMATE'].includes(record.spatial.precision)?['location' as const]:[]),
    ...(!details?.sectorId?['sector' as const]:[]),...(!details?.areaId?['area' as const]:[]),...(!details?.regionId?['region' as const]:[]),
  ];
}
export function isClimbComplete(record:ClimbingRecord):boolean{
  return record.review!=='MARKED_PENDING'&&!record.verification?.unverified.some(isCliffPlacementMark)&&missingClimbElements(record).length===0&&remainingClimbProcessing(record).length===0&&
    (!record.climb?.drawings.length||record.media.some(m=>m.publication?.expectedClimbIds.includes(record.id)));
}
/** Minimum location is broader than a complete climb's measured/estimated point.
 * A sketch, containing boundary or cited whereabouts is enough; no location is not. */
export function hasClimbLocation(record:ClimbingRecord):boolean{
  return Boolean(record.climb?.locationHint||record.spatial.evidenceIds.length&&
    (record.spatial.footprint||record.spatial.point&&record.spatial.precision!=='UNKNOWN'));
}
export const RockSuiteClimbDeliverySchema=z.object({
  schemaVersion:z.union([z.literal(1),z.literal(2)]),contract:z.enum(['rocksuite.climb-delivery.v1','rocksuite.source-contribution.v2']),
  idempotencyKey:Uuid,sourceId:Uuid,sourceDocumentId:Uuid,sourceSha256:Sha,
  climbId:RecordIdSchema,revision:z.number().int().positive().safe(),revisionId:Uuid,previousRevisionId:Uuid.nullable(),
  operation:z.enum(['UPSERT','WITHDRAW']),assembly:ClimbAssemblySchema,
  records:z.array(RockSuiteRecordSchema).min(1).max(256),
  approvals:z.array(ClimbApprovalReferenceSchema).max(500),
  /** PENDING_COMPLETION hides an accepted climb until a complete revision returns; people's work is kept. */
  withdrawal:z.object({kind:z.enum(['SOURCE_RETIRED','CLIMB_RETRACTED','PENDING_COMPLETION']),requestId:Uuid,actorId:Uuid,reason:z.string().min(1).max(2000)}).strict().optional(),
  sources:z.array(z.object({sourceDocumentId:Uuid,sha256:Sha}).strict()).min(1).max(256),
  /** Exact producer-owned context contributions to release. Independent work is never withdrawn. */
  releaseContextIds:z.array(RecordIdSchema).max(256),
  retireLegacyContext:z.array(RetiredContextSchema).max(256),
}).strict().superRefine((delivery,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  // Rules 5 checks completeness itself, with a named reason (validateCurrentClimbDelivery).
  const coded=delivery.operation==='UPSERT'&&ACCEPTED_CLIMB_RULES.includes(delivery.assembly.rulesVersion??0);
  if((delivery.schemaVersion===2)!==(delivery.contract==='rocksuite.source-contribution.v2'))issue('Source contribution contract/version mismatch');
  if(delivery.operation==='UPSERT'&&(!delivery.approvals.length||delivery.withdrawal)||delivery.operation==='WITHDRAW'&&!delivery.withdrawal)issue('A source withdrawal requires its own authorization');
  const records=new Map<string,ClimbingRecord>();
  for(const input of delivery.records){
    const parsed=ClimbingRecordSchema.safeParse({...input.fields,id:input.id,revision:input.revision});
    if(!parsed.success){issue('Invalid RockSuite Record: '+input.id);continue;}
    if(delivery.operation==='UPSERT'&&parsed.data.stage==='ARCHIVED')issue('An import requires active climb context');
    if(input.referenceRevision!==undefined){
      const exactCliff=(delivery.assembly.rulesVersion===8||delivery.assembly.rulesVersion===9)&&parsed.data.kind==='CLIFF'&&
        delivery.records.some(row=>row.id===delivery.climbId&&row.fields.climb?.rockId===input.id);
      if(!(['SECTOR','AREA','REGION'].includes(parsed.data.kind)||exactCliff)||input.aliases.length||input.replaces.length||input.evidenceIds.length)
        issue('Existing context references cannot assert source claims or aliases');
    }else if(!parsed.data.sources.some(s=>s.sourceId===delivery.sourceId))issue('Each record must retain its source identity');
    if(delivery.operation==='UPSERT'){
      const {information,kind}=parsed.data;
      const citedByRecord=(entry:{sourceId?:string|undefined;evidenceIds?:string[]|undefined})=>
        entry.sourceId===delivery.sourceId&&entry.evidenceIds!==undefined&&entry.evidenceIds.length>0&&
        entry.evidenceIds.every(id=>input.evidenceIds.includes(id));
      for(const entry of information?.gradeReadings??[])if(!citedByRecord(entry))
        issue('A printed grade must cite its own record’s source evidence');
      if(kind==='PROBLEM'&&information?.equipment?.some(entry=>!citedByRecord(entry)))
        issue('A problem equipment observation must cite its own record’s source evidence');
    }
    if(records.has(input.id))issue('Duplicate RockSuite Record');records.set(input.id,parsed.data);
    if(new Set(input.replaces.map(r=>r.key)).size!==input.replaces.length||input.replaces.some(r=>!replacementKey(r.key,delivery.sourceId)||r.key==='rocksuite:'+delivery.sourceId+':'+input.id))
      issue('Only this source can replace its own previous contributions');
  }
  if([...records.values()].some(r=>r.discoveryOrigins?.length))issue('Discovery provenance is owner-retained and cannot be supplied by a source delivery');
  if([...records.values()].some(r=>r.ratings||r.sourceResolution||r.verification||r.review||r.parkingEstimate?.basis==='GUIDE_SKETCH'||r.media.some(m=>m.publication)))issue('Resolved fields and rendered publications are owner-issued');
  const climbs=[...records.values()].filter(r=>isClimb(r.kind)),climb=records.get(delivery.climbId);
  if(climbs.length!==1||!climb||!isClimb(climb.kind)||!climb.climb){issue('One identified RockSuite Climb is required');return;}
  const details=climb.climb;
  if(details.routeId&&climb.kind!=='PITCH')issue('Only a pitch has an owning route');
  if(climb.generated)issue('An invented name cannot identify a climb');
  if(delivery.operation==='UPSERT'&&delivery.assembly.rulesVersion!==4&&!coded&&!hasClimbLocation(climb))issue('A climb needs at least source-supported whereabouts');
  const evidenceIds=new Set(delivery.records.flatMap(r=>r.evidenceIds));
  if(delivery.operation==='UPSERT'&&[...climb.spatial.evidenceIds,...details.locationHint?.evidenceIds??[]].some(id=>!evidenceIds.has(id)))
    issue('Climb location must retain its supporting evidence');
  // 2.11.0: an inherited whereabouts names one of the climb's own declared ancestors, of the kind it states.
  const origin=details.locationHint?.inheritedFrom;
  if(origin&&(![details.rockId,details.sectorId,details.areaId,details.regionId].includes(origin.id)||records.get(origin.id)?.kind!==origin.kind))
    issue('An inherited location hint names one of its climb\'s declared ancestors');
  if(climb.parentId!==(details.ownership==='ROCK'?details.rockId:details.sectorId))issue('A climb must retain its declared physical ownership');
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
  for(const r of records.values())if(r.kind==='PARKING'&&details.sectorId&&r.sectorIds.includes(details.sectorId)||r.kind==='APPROACH'&&r.sectorId===details.sectorId&&details.sectorId){
    if(r.parentId!==details.areaId&&r.parentId!==details.regionId)issue('Access must belong to the delivered branch');
    expected.add(r.id);for(const id of r.segmentIds)expected.add(id);
  }
  if([...records.keys()].some(id=>!expected.has(id))||[...expected].some(id=>!records.has(id)))issue('Disconnected or missing supporting context');
  const missing=new Set(missingClimbElements(climb)),omitted=new Set(details.omissions.map(o=>o.element));
  const processing=new Set(delivery.assembly.rulesVersion===4?details.processing?.map(p=>p.element)??[]:[]);
  if(omitted.size!==details.omissions.length||[...omitted].some(element=>!missing.has(element))||
    !coded&&[...missing].some(element=>!omitted.has(element)&&!processing.has(element)))
    issue('Missing information requires a verified omission or explicit pending/failed work');
  if(!coded)for(const record of records.values())if(record.parentId===null&&['SECTOR','AREA','BOULDER','CLIFF'].includes(record.kind)){
    const element=record.kind==='SECTOR'?'area':record.kind==='AREA'?'region':'sector';
    if(!record.parentOmission||record.parentOmission.element!==element||!details.omissions.some(o=>JSON.stringify(o)===JSON.stringify(record.parentOmission)))issue('Unknown context parents require the same established omission');
  }
  if(!coded)for(const omission of details.omissions)if(!verifiedOmission(delivery,omission))issue('Omissions require retained source assessments');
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
/** A new upsert broke a named delivery rule. `reason` is stable: it names the rule a producer must satisfy. */
export class ClimbRulesRefusal extends Error{
  constructor(readonly reason:string){super(reason);this.name='ClimbRulesRefusal';}
}
type Omission=NonNullable<ClimbingRecord['climb']>['omissions'][number];
/** An omission counts only with its retained independent assessment and the exact source version it assessed. */
export function verifiedOmission(delivery:Pick<RockSuiteClimbDelivery,'assembly'|'sources'>,omission:Omission){
  return delivery.assembly.assessmentIds.includes(omission.assessmentId)&&
    delivery.sources.some(s=>s.sourceDocumentId===omission.sourceDocumentId&&s.sha256===omission.sourceSha256);
}
/** Why a PATH_SEGMENT's Valhalla comparisons are incomplete, or undefined when they are complete.
 * TRACE chunks chain from vertex 0 of the compared stretch (each next `first` is the previous `last`, at most
 * 512 points each); a ROUTE is the segment's only entry and fixes its geometry: ROUTED is a solid mapped path,
 * NO_ROUTE exactly the straight [from, to] estimated connector. Rules 7: a ROUTED connector may begin and end with a route
 * stub, a straight two-point estimated connector, around its one mapped section. The owner checks the bytes against its ledger. */
export function routeStubSection(section:ApproachSection|undefined):boolean{
  return section?.mode==='FREE'&&section.path?.classification==='ESTIMATED_CONNECTOR'&&section.coordinates.length===2;
}
export function traceComparisonIssue(fields:Pick<ClimbingRecord,'traceComparisons'|'pathSections'|'line'>):string|undefined{
  const list=fields.traceComparisons;
  if(!list?.length)return 'missing';
  if(list.some(c=>!c.mode||!c.chunkId||!c.traceSha256||c.graphSha256===null))return 'incomplete';
  if(list.some(c=>c.mode==='ROUTE')){
    const c=list[0]!,sections=fields.pathSections??[],section=sections[0];
    if(list.length!==1||c.first!==0||c.last!==1)return 'route_range';
    if(!fields.line)return 'route_sections';
    if(c.outcome==='NO_ROUTE'){
      if(sections.length!==1||section?.mode!=='FREE'||!section.path)return 'route_sections';
      return section.path.classification==='ESTIMATED_CONNECTOR'&&fields.line.coordinates.length===2?undefined:'no_route_geometry';
    }
    const lead=sections.length>1&&routeStubSection(sections[0])?1:0,tail=sections.length-lead>1&&routeStubSection(sections.at(-1))?1:0;
    const mapped=sections.slice(lead,sections.length-tail);
    if(mapped.length!==1||mapped[0]!.mode!=='FREE'||!mapped[0]!.path)return 'route_sections';
    const path=mapped[0]!.path;
    return !['ESTIMATED_CONNECTOR','OFF_PATH'].includes(path.classification)&&path.sources.some(s=>s.kind==='OSM')?undefined:'routed_geometry';
  }
  const ordered=[...list].sort((a,b)=>a.first-b.first);
  if(ordered[0]!.first!==0)return 'chain';
  for(const [i,c] of ordered.entries()){
    if(c.last-c.first+1>512)return 'chunk';
    if(i&&c.first!==ordered[i-1]!.last)return 'chain';
  }
  return undefined;
}
/** Historical envelopes remain decodable. Every new upsert must satisfy the
 * current producer rules, at enqueue, send and the authenticated intake. */
/** A record's unverified marks name markable paths, once each, that the record states. A climb's whereabouts text is
 * markable only beside other whereabouts: when it is the only one, the doubt is where the climb is, and that stays held. */
function assertUnverifiedReadings(input:z.infer<typeof RockSuiteRecordSchema>,delivery:RockSuiteClimbDelivery){
  const keys=input.unverified!.map(pathKey);
  if(new Set(keys).size!==keys.length)throw new ClimbRulesRefusal('unverified_path_repeated');
  if(input.referenceRevision!==undefined)throw new ClimbRulesRefusal('unverified_field_not_stated');
  for(const mark of input.unverified!){
    const issue=unverifiedPathIssue(mark);if(issue)throw new ClimbRulesRefusal(issue);
    if(!statesPath(input.fields,input.assertedFields,mark))throw new ClimbRulesRefusal('unverified_field_not_stated');
    if(isCliffPlacementMark(mark)){
      const cliff=delivery.records.find(row=>row.id===input.fields.climb?.rockId);
      if((delivery.assembly.rulesVersion!==8&&delivery.assembly.rulesVersion!==9)||delivery.assembly.publication!=='MARKED_PENDING'||delivery.climbId!==input.id||
        cliff?.fields.kind!=='CLIFF'||!cliff.fields.name||cliff.fields.generated||input.fields.climb?.ownership!=='ROCK'||
        input.fields.parentId!==cliff.id||cliff.fields.parentId!==input.fields.climb.sectorId)
        throw new ClimbRulesRefusal('marked_cliff_placement_invalid');
      if(!mark.evidenceIds?.every(id=>input.evidenceIds.includes(id)&&
        (cliff.referenceRevision!==undefined||cliff.evidenceIds.includes(id))))
        throw new ClimbRulesRefusal('marked_cliff_placement_evidence_required');
      continue;
    }
    if(mark.evidenceIds)throw new ClimbRulesRefusal('unverified_field_evidence_not_supported');
    if(mark.field==='climb'){
      const climb=input.fields.climb!,rock=climb.rockId?delivery.records.find(r=>r.id===climb.rockId):undefined;
      const elsewhere=hasClimbLocation({...input.fields,id:input.id,revision:input.revision,climb:{...climb,locationHint:undefined}} as ClimbingRecord)||
        climb.ownership==='ROCK'&&rock!==undefined&&['BOULDER','CLIFF'].includes(rock.fields.kind);
      if(!elsewhere)throw new ClimbRulesRefusal('unverified_whereabouts');
    }
  }
}
export function validateCurrentClimbDelivery(raw:unknown):RockSuiteClimbDelivery{
  const delivery=RockSuiteClimbDeliverySchema.parse(raw);
  const require=(condition:unknown,reason:string)=>{if(!condition)throw new ClimbRulesRefusal(reason);};
  require(delivery.contract==='rocksuite.source-contribution.v2','source_contribution_v2_required');
  if(delivery.operation==='WITHDRAW'){
    require(!delivery.assembly.publication,'marked_publication_disposition_invalid');
    return delivery;
  }
  const main=delivery.records.find(r=>r.id===delivery.climbId)!;
  if(delivery.assembly.publication)require((delivery.assembly.rulesVersion===8||delivery.assembly.rulesVersion===9)&&delivery.assembly.humanReview==='REQUIRED'&&
    main.unverified?.length&&!delivery.records.some(r=>r.id!==main.id&&r.unverified),
    'marked_publication_disposition_invalid');
  for(const input of delivery.records)if(input.unverified)assertUnverifiedReadings(input,delivery);
  require(ACCEPTED_CLIMB_RULES.includes(delivery.assembly.rulesVersion??0),'climb_preparation_rules_required');
  const records=new Map(delivery.records.map(r=>[r.id,r.fields]));
  const climb=records.get(delivery.climbId)!,details=climb.climb!;
  const occurrence=delivery.assembly.rulesVersion===10;
  if(occurrence){
    for(const input of delivery.records){
      if(input.referenceRevision!==undefined)continue;
      for(const source of input.fields.sources){
        const cited=source.citations??[];
        require(cited.every(c=>source.sourceId===delivery.sourceId&&input.evidenceIds.includes(c.evidenceId)&&
          delivery.sources.some(s=>s.sourceDocumentId===c.documentId&&s.sha256===c.sha256)),'guide_citation_binding_required');
        require(new Set(source.gaps?.map(g=>g.field)).size===(source.gaps?.length??0),'guide_gap_duplicate');
      }
    }
    const sources=climb.sources.filter(s=>s.sourceId===delivery.sourceId);
    const citations=sources.flatMap(s=>s.citations??[]);
    const identity=climb.name||climb.printedLabel;
    require(identity&&citations.some(c=>['name','source_name','source_label'].includes(c.field)&&c.quote===identity),
      'guide_occurrence_identity_required');
    const printedEntry=sources.some(s=>s.citations?.some(entry=>entry.field==='guide_entry'&&entry.page&&entry.path&&
      identity&&entry.quote?.includes(identity)&&s.citations?.some(c=>['name','source_name','source_label'].includes(c.field)&&
        c.quote===identity&&c.documentId===entry.documentId&&c.sha256===entry.sha256&&c.page===entry.page&&c.path===entry.path)));
    require(citations.some(c=>c.field==='subject_relation'||c.field==='source_whereabouts')||details.routeId||printedEntry,
      'guide_occurrence_context_required');
    if(climb.grade)require(citations.some(c=>c.field==='grade'&&!c.qualifier&&c.quote?.trim()===climb.grade!.value.trim()),'guide_grade_citation_required');
  }
  // Source line work is independent per publisher original. A source may keep approved drawings on other
  // views; neither accepted artwork on the same view nor an unrelated false omission can coexist with its hold.
  const allWork=details.processing??[],processing=allWork.filter(work=>work.element==='line'),pendingLine=processing.length>0,
    pendingAssessments=allWork.filter(work=>work.sourceAssessment!==undefined),
    pendingLocation=pendingAssessments.find(work=>work.element==='location'),
    pendingMap=pendingAssessments.find(work=>work.element==='container_maps');
  require(!delivery.records.some(row=>row.id!==main.id&&row.fields.climb?.processing?.some(work=>work.source||work.sourceAssessment)),
    'climb_processing_not_allowed');
  if(details.processing!==undefined){
    require((delivery.assembly.rulesVersion===8||delivery.assembly.rulesVersion===9)&&allWork.length&&(!main.assertedFields||main.assertedFields.includes('climb'))&&
      allWork.every(work=>work.status==='PENDING'&&(work.element==='line'&&work.source||delivery.assembly.rulesVersion===9&&work.sourceAssessment)),
      'climb_processing_not_allowed');
    require(new Set(allWork.map(work=>work.key)).size===allWork.length,pendingAssessments.length?'climb_processing_scope_conflict':'climb_pending_line_scope_conflict');
    if(pendingLine){
    require(processing.every(({source})=>source!.sourceDocumentId===delivery.sourceDocumentId&&source!.sourceSha256===delivery.sourceSha256&&
      source!.evidenceIds.every(id=>main.evidenceIds.includes(id))),'climb_pending_line_evidence_required');
    require(new Set(processing.map(work=>work.key)).size===processing.length,'climb_pending_line_scope_conflict');
    const blocked=new Set<string>();
    for(const {source} of processing){
      const ids=[...new Set([source!.originalPhotoSha256,source!.projectedPhotoSha256].filter((id):id is string=>Boolean(id)))];
      require(!ids.some(id=>blocked.has(id)),'climb_pending_line_scope_conflict');
      for(const id of ids)blocked.add(id);
    }
    const positiveOriginals=[...details.drawings.map(d=>climb.media.find(m=>m.id===d.photoId&&m.sha256===d.photoSha256&&m.kind==='PHOTO')?.preparation?.originalSha256),
      ...climb.media.filter(m=>m.kind==='TOPO').map(m=>m.preparation?.originalSha256)];
    const allScoped=processing.every(({source})=>source!.originalPhotoSha256!==undefined);
    require(allScoped||processing.length===1,'climb_pending_line_scope_conflict');
    require((!positiveOriginals.length||allScoped&&positiveOriginals.every(id=>id!==undefined&&!blocked.has(id)))&&
      !climb.line&&!climb.pathSections?.length&&!details.omissions.some(o=>o.element==='line'),
      'climb_pending_line_conflicting_assertion');
    }
  }
  require(pendingAssessments.length===Number(Boolean(pendingLocation))+Number(Boolean(pendingMap)),
    'climb_pending_assessment_scope_conflict');
  if(pendingAssessments.length)require(delivery.assembly.rulesVersion===9&&pendingAssessments.every(work=>{
    const source=work.sourceAssessment!;return source.sourceDocumentId===delivery.sourceDocumentId&&source.sourceSha256===delivery.sourceSha256&&
      source.sectorId===details.sectorId&&source.evidenceIds.every(id=>main.evidenceIds.includes(id));
  }), 'climb_pending_assessment_evidence_required');
  const markedCliff=main.unverified?.some(isCliffPlacementMark);
  if(!occurrence)require(details.sectorId&&details.areaId&&details.regionId,'climb_container_ancestry_required');
  const rock=details.rockId?records.get(details.rockId):undefined;
  if(!occurrence||details.rockId)require(details.ownership==='ROCK'&&rock&&['BOULDER','CLIFF'].includes(rock.kind)&&
    rock.parentId===details.sectorId&&climb.parentId===details.rockId,'climb_physical_rock_required');
  // User rule 2026-11-20 (via e7, Boulder Azul): "only bouldering problems get a physical boulder. trad and sport always are
  // on cliffs". A route or pitch on a boulder is a misread rock (or climb); it never reaches the apps. The converse (a
  // problem on a cliff) was not ruled on and stays allowed (docs/rocksuite-v2.md: either rock holds a problem).
  require(!(['ROUTE','PITCH'].includes(climb.kind)&&rock?.kind==='BOULDER'),'climb_rock_kind_mismatch');
  const evidence=new Set(delivery.records.flatMap(r=>r.evidenceIds));
  const cliffContext=delivery.records.find(row=>row.id===details.rockId)!;
  if(rock)require(cliffContext.referenceRevision!==undefined||rock.spatial.evidenceIds.every(id=>evidence.has(id)),'rock_position_evidence_required');
  const record={...climb,id:delivery.climbId,revision:delivery.records.find(r=>r.id===delivery.climbId)!.revision} as ClimbingRecord;
  if(pendingLocation)require(['ROUTE','PITCH'].includes(climb.kind)&&rock!.kind==='CLIFF'&&Boolean(rock!.name)&&!rock!.generated&&
    !climb.spatial.point&&!climb.spatial.footprint&&!climb.spatial.measurement&&climb.spatial.precision==='UNKNOWN'&&
    !rock!.spatial.point&&!rock!.spatial.footprint&&!rock!.spatial.measurement&&rock!.spatial.precision==='UNKNOWN'&&
    !details.omissions.some(o=>o.element==='location'),'climb_pending_location_conflicting_assertion');
  const sectorInput=delivery.records.find(row=>row.id===details.sectorId);
  const mapScope=sectorInput?.fields.container?.guideMaps;
  require((mapScope?.status==='PENDING')===Boolean(pendingMap),'climb_pending_map_scope_conflict');
  if(pendingMap&&mapScope?.status==='PENDING'){
    const source=pendingMap.sourceAssessment!;
    require(sectorInput!.referenceRevision===undefined&&sectorInput!.fields.kind==='SECTOR'&&!sectorInput!.fields.generated&&
      Boolean(sectorInput!.fields.name)&&(!sectorInput!.assertedFields||sectorInput!.assertedFields.includes('container'))&&
      source.evidenceIds.every(id=>sectorInput!.evidenceIds.includes(id))&&
      Object.keys(source).every(key=>key==='evidenceIds'?JSON.stringify(source.evidenceIds)===JSON.stringify(mapScope.source.evidenceIds):
      source[key as keyof typeof source]===mapScope.source[key as keyof typeof source])&&pendingMap.reason===mapScope.reason,'climb_pending_map_scope_conflict');
  }
  require(missingClimbElements(record).every(element=>element==='line'&&pendingLine||element==='location'&&(markedCliff||pendingLocation)||
    details.omissions.some(o=>o.element===element&&verifiedOmission(delivery,o))||
    occurrence&&climb.sources.some(s=>s.sourceId===delivery.sourceId&&s.gaps?.some(g=>g.field===element))),
    'climb_missing_element_unverified');
  require(hasClimbLocation(record)||markedCliff||pendingLocation||occurrence,'climb_whereabouts_required');
  const approaches=delivery.records.filter(r=>r.fields.kind==='APPROACH'&&r.fields.approachClassification).map(r=>r.id).sort();
  for(const {id,fields:r,referenceRevision,assertedFields,evidenceIds} of delivery.records){
    if(r.container?.guideMaps.status==='PENDING')require(id===details.sectorId&&Boolean(pendingMap), 'climb_pending_map_scope_conflict');
    if(referenceRevision!==undefined)continue;
    // A parking the guide only draws keeps its drawing as evidence (user 2026-11-20). A served-by contribution
    // (servesParkingOnly) copies the printed parking's position and states none of it.
    if(r.kind==='PARKING'&&r.spatial.precision==='SKETCH'&&!servesParkingOnly({key:'rocksuite:',fields:r,assertedFields}))
      require(r.spatial.point&&r.spatial.evidenceIds.length&&r.spatial.evidenceIds.every(e=>evidence.has(e)),'sketch_parking_evidence_required');
    if(['SECTOR','AREA','REGION'].includes(r.kind)){
      require(r.container||r.generated||occurrence,'container_preparation_required');
      if(r.container){const c=r.container;
      require(c.neighbourEvidenceIds.every(e=>evidence.has(e)),'container_neighbour_evidence_required');
      require(c.boundary.basis==='UNKNOWN'||c.boundary.evidenceIds.length&&c.boundary.evidenceIds.every(e=>evidence.has(e)),
        'container_boundary_evidence_required');
      const maps=r.media.filter(m=>m.kind==='SOURCE_MAP');
      if(c.guideMaps.status==='PRESENT'){
        const ids=new Set(maps.map(m=>m.source?.mapId));
        require(ids.size===c.guideMaps.mapIds.length&&c.guideMaps.mapIds.every(mapId=>
          maps.some(m=>m.source?.mapId===mapId&&m.source.role==='PAGE')),'container_original_maps_required');
      }else if(c.guideMaps.status==='ABSENT'){
        const a=c.guideMaps.assessment;
        require(!maps.length&&delivery.assembly.assessmentIds.includes(a.assessmentId)&&
          delivery.sources.some(s=>s.sourceDocumentId===a.sourceDocumentId&&s.sha256===a.sourceSha256),'container_map_absence_unverified');
      }else require(!maps.length&&Boolean(pendingMap),'container_pending_map_conflicting_assertion');
      if(r.kind==='SECTOR'){
        require(c.access,'sector_access_completeness_required');const a=c.access!;
        require(a.complete===(!a.missing.length),'sector_access_completeness_conflict');
        require(a.parkingIds.every(p=>records.get(p)?.kind==='PARKING')&&
          a.approachIds.every(p=>records.get(p)?.kind==='APPROACH'&&records.get(p)?.sectorId===id),'sector_access_references_invalid');
        // Rules 6: a source that gives the parking but states no walk (boulders by the lot, Praia da Adraga) is complete
        // with its verified NOT_STATED verdict; the owner computes the walk.
        if(r.approachNotStated)require(r.approachNotStated.evidenceIds.every(e=>evidence.has(e))&&!a.approachIds.length,'approach_not_stated_evidence_required');
        if(a.complete){
          require(a.parkingIds.length&&(a.approachIds.length||r.approachNotStated),'complete_sector_access_required');
          if(a.approachIds.length)require(a.approachIds.some(p=>{
            const approach=records.get(p)!,parking=approach.parkingId?records.get(approach.parkingId):undefined;
            const first=records.get(approach.segmentIds[0]??'')?.line?.coordinates[0];
            const last=records.get(approach.segmentIds.at(-1)??'')?.line?.coordinates.at(-1);
            return parking?.spatial.point&&a.parkingIds.includes(approach.parkingId!)&&first&&last&&r.spatial.footprint&&
              JSON.stringify(first)===JSON.stringify(parking.spatial.point.coordinates)&&pointReachesSector(r.spatial.footprint,last);
          }),'complete_sector_requires_connected_approach');
        }
      }
      }
    }
    for(const media of r.media)if(media.source?.joinedPages)
      require(media.source.joins?.length===media.source.joinedPages.length-1,'guide_spread_continuity_required');
    if(r.kind==='PARKING'&&r.parkingEstimate)
      require(r.parkingEstimate.evidenceIds.every(id=>evidence.has(id)),'estimated_parking_evidence_required');
    if(r.kind==='PATH_SEGMENT'){
      require(r.pathSections?.length&&r.pathSections.every(s=>s.mode==='FREE'?s.path:s.connectors.every(c=>c.path)),
        'shared_guide_trail_binding_required');
      // No approach geometry without a Valhalla comparison (user decision 2026-11-18).
      require(!traceComparisonIssue(r),'approach_trace_comparison_required');
    }
    if(r.kind==='APPROACH'){
      const guide=r.sourceAccess?.guideEvidence;
      require(guide&&guide.sourceId===delivery.sourceId&&delivery.sources.some(s=>s.sourceDocumentId===guide.edition)&&evidence.has(guide.evidenceId),
        'guide_approach_evidence_required');
      for(const segmentId of r.segmentIds){
        const segment=records.get(segmentId);
        require(segment?.pathSections?.length&&segment.pathSections.every(s=>s.mode==='FREE'?s.path:s.connectors.every(c=>c.path)),
          'shared_guide_trail_binding_required');
      }
      // Technical passages (2.8.0) a source states: bound to its evidence, and on the walk when positioned.
      if(r.approachPassages?.length){
        require(r.approachPassages.every(p=>p.origin==='SOURCE'),'approach_passage_origin');
        require(r.approachPassages.every(p=>p.evidenceIds.every(e=>evidence.has(e))),'approach_passage_evidence_required');
        const lines=r.segmentIds.map(id=>records.get(id)?.line?.coordinates).filter((l):l is [number,number][]=>Boolean(l&&l.length>=2));
        if(lines.length)require(r.approachPassages.every(p=>[p.position.point,p.position.bottom].every(point=>!point||
          lines.some(line=>(nearestOnLine(point,line)?.distance??Infinity)<=PASSAGE_WALK_METRES))),'approach_passage_off_walk');
        // A passage's climbs (2.8.3) are climbs of this approach's sector; those this delivery carries are checked here, the
        // owner checks the rest against its graph on write.
        require(r.approachPassages.every(p=>(p.climbIds??[]).every(id=>{const climb=records.get(id);
          return !climb||isClimb(climb.kind)&&Boolean(r.sectorId)&&climb.climb?.sectorId===r.sectorId;})),'approach_passage_climb_scope');
      }
      // Rules 6: a classification is optional (source-stated claims only); when present it stays bound to its evidence.
      if(r.approachClassification){
      const c=r.approachClassification;
      require(delivery.assembly.assessmentIds.includes(c.assessmentId),'approach_assessment_required');
      require([...c.distance.evidenceIds,...c.steepness.evidenceIds,...c.exposure.evidenceIds].every(e=>evidence.has(e)),
        'approach_classification_evidence_required');
      const parts=r.segmentIds.map(id=>records.get(id)?.line?.coordinates);
      const line=parts.length&&parts.every(Boolean)?joinApproachCoordinates(parts as [number,number][][]):null;
      const metres=line?approachLength(line):r.sourceAccess?.metres??null;
      require((metres===null?c.distance.metres===null:c.distance.metres!==null&&Math.abs(c.distance.metres-metres)<0.01)&&
        c.distance.basis===(line?(r.segmentIds.some(id=>hasEstimatedSection(records.get(id)?.pathSections))?'ESTIMATED_GEOMETRY':'GEOMETRY'):metres?'SOURCE_STATED':'UNKNOWN')&&
        c.distance.stars===(metres===null?null:metres<=500?3:metres<=2000?2:1),'approach_distance_mismatch');
      // A stated preference ("recommended", "main access") is bound to the guide's evidence; a ranking is never a claim.
      if(c.preference.policy==='SOURCE_STATED')require(c.preference.preferred&&c.preference.candidateIds.length&&
        c.preference.candidateIds.every(e=>evidence.has(e)),'approach_stated_preference_evidence_required');
      }
    }
    // A guide drawing (2.7.1) is this source's own page: its figure names this source and a delivered document version.
    for(const media of r.media)if(media.kind==='GUIDE_DRAWING')
      require(media.source?.sourceId===delivery.sourceId&&delivery.sources.some(s=>s.sourceDocumentId===media.source?.sourceDocumentId),'guide_drawing_source_binding');
    for(const media of r.media)if(media.kind==='PHOTO'){
      if(media.documentaryPhoto){
        const citation=media.documentaryPhoto;
        require(id===delivery.climbId&&citation.sourceId===delivery.sourceId&&citation.sourceDocumentId===delivery.sourceDocumentId&&
          evidenceIds.includes(citation.evidenceId),'documentary_photo_source_binding');
        continue;
      }
      if(media.imageView?.role==='ORIGINAL'){
        require(media.sha256===media.imageView.originalSha256,'original_topo_binding');
        const overlays=details.drawings.filter(d=>d.photoId===media.id);
        const citations=r.sources.filter(s=>s.sourceId===delivery.sourceId).flatMap(s=>s.citations??[]);
        if(occurrence&&media.kind==='PHOTO')require(citations.some(c=>c.field==='rock_photo'&&c.frame?.sha256===media.sha256),
          'guide_photograph_citation_required');
        require(overlays.every(d=>occurrence&&id===delivery.climbId&&media.kind==='PHOTO'&&
          citations.some(c=>c.field==='topo_line'&&c.frame?.sha256===d.photoSha256&&
            JSON.stringify(c.frame.points?.map(p=>[p.x,p.y]))===JSON.stringify(d.points.map(p=>[p.x,p.y])))),
          'original_topo_cannot_receive_overlay');
        continue;
      }
      require(media.preparation&&media.preparation.outputSha256===media.sha256,'topo_preparation_required');
      require(['CLEANED','ALREADY_CLEAN'].includes(media.preparation!.outcome),'topo_clean_display_required');
      require(delivery.assembly.assessmentIds.includes(media.preparation!.verificationId),'topo_verification_required');
      require(media.preparation!.sourceId===delivery.sourceId&&delivery.sources.some(s=>s.sourceDocumentId===media.preparation!.sourceDocumentId),'topo_source_binding');
    }
  }
  // Rules 6 dropped one_preferred_approach_required, approach_preference_binding and approach_preference_calculation_mismatch:
  // the owner decides each sector's preferred approach (approach-preference.ts). At most one walk can be stated preferred.
  const stated=approaches.filter(id=>{const p=records.get(id)?.approachClassification?.preference;return p?.policy==='SOURCE_STATED'&&p.preferred;})
    .map(id=>records.get(id)!.sectorId);
  require(new Set(stated).size===stated.length,'one_stated_preferred_approach');
  // Each delivered record is one claim: its boundary basis and its own outline must agree (2.8.7).
  assertImportedBoundaries(delivery.records.map(r=>ClimbingRecordSchema.parse({...r.fields,id:r.id,revision:r.revision})),undefined,{claims:true});
  return delivery;
}
export const RockSuiteClimbReceiptSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.climb-receipt.v1'),
  id:Uuid,idempotencyKey:Uuid,payloadSha256:Sha,climbId:RecordIdSchema,revisionId:Uuid,revision:z.number().int().positive().safe(),
  operation:z.enum(['UPSERT','WITHDRAW']),complete:z.boolean(),receivedAt:z.string().datetime({offset:true}),through:z.string().regex(/^\d+$/u),
}).strict();
export const PendingPhotoBindingSchema=z.object({
  key:RecordIdSchema,sourceDocumentId:Uuid,sourceSha256:Sha,originalPhotoSha256:Sha,projectedPhotoSha256:Sha,
  catalogAssetId:Uuid,catalogReceiptSha256:Sha,
}).strict();
export const PendingAssessmentBindingSchema=z.object({key:RecordIdSchema,element:z.enum(['location','container_maps']),
  source:PendingSourceAssessmentSchema,
  originals:z.array(z.object({id:Sha,sha256:Sha,kind:z.enum(['website-assessment-page','website-assessment-map','website-assessment-image']),role:z.string().min(1).max(64)}).strict()).min(1).max(14),
}).strict();
export const RockSuiteClimbSealSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.climb-seal.v1'),
  idempotencyKey:Uuid,payloadSha256:Sha,assemblyId:Uuid,dependencySha256:Sha,
  generatedAt:z.string().datetime({offset:true}),expiresAt:z.string().datetime({offset:true}),evidenceSha256:Sha,
  pendingPhotoBindings:z.array(PendingPhotoBindingSchema).min(1).max(512).optional(),
  pendingAssessmentBindings:z.array(PendingAssessmentBindingSchema).min(1).max(2).optional(),
}).strict();

export const SourceContributionV2Schema=RockSuiteClimbDeliverySchema.refine(value=>value.schemaVersion===2&&value.contract==='rocksuite.source-contribution.v2','SourceContributionV2 required');

/** A reference carries just the container snapshot needed for assembly checks.
 * The owner keeps its actual fields; no copied field becomes a source claim. */
export function sourceContextReference(record:ClimbingRecord){
  const {id,revision,...fields}=record;
  return {id,referenceRevision:revision,fields:{...fields,media:[],sources:[],establishment:[],characteristics:[],
    container:undefined,information:undefined,sourceResolution:undefined},aliases:[],evidenceIds:[],replaces:[]};
}
