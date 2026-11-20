import {z} from 'zod';
import {ClimbingRecordSchema,RecordFieldsSchema,RecordIdSchema} from './model.js';
import {ClimbApprovalReferenceSchema} from './climb-delivery.js';
import {FACILITY_PROPERTIES,facilityAliases,publicClimbingFacility,type FacilityDetails} from './facility.js';

/** RockSuite facility contributions (user decisions 2026-11-19): Rockingest reads its gym sources, assembles one record
 * per venue and publishes it automatically. A checked reading counts as verification; Rockingest may create venues,
 * keyed by explicit outside identities only; people's Rockdev corrections still win. The owner refuses a contribution
 * that breaks a facility rule with a stable reason, at enqueue, send and the authenticated intake. */
export const FACILITY_RULES_VERSION=1;
export const FACILITY_CONTRIBUTION_CONTRACT='rocksuite.facility-contribution.v1';
/** One Rockingest contribution per venue, assembled across its sources. It supersedes other contributions, the reviewed
 * seed included, for each value it states. */
export const FACILITY_CONTRIBUTION_PREFIX='rocksuite-facility:';
export const facilityContributionKey=(facilityId:string)=>FACILITY_CONTRIBUTION_PREFIX+facilityId;

const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
const Uuid=z.string().uuid();
const Time=z.string().datetime({offset:true});
const unique=(values:readonly string[])=>new Set(values).size===values.length;
const Ids=(min:number,max:number)=>z.array(RecordIdSchema).min(min).max(max).refine(unique,'Identities must be unique');

/** The facts a reading can establish, each bound to the verified readings that state it. */
export const FacilityFactSchema=z.enum(['name','website','address','status','access','accessNotes','openingHours','capabilities','boards']);
export type FacilityFact=z.infer<typeof FacilityFactSchema>;
const FactIds=Ids(1,256);
export const FacilityFactEvidenceSchema=z.object({name:FactIds.optional(),website:FactIds.optional(),address:FactIds.optional(),
  status:FactIds.optional(),access:FactIds.optional(),accessNotes:FactIds.optional(),openingHours:FactIds.optional(),
  capabilities:FactIds.optional(),boards:FactIds.optional()}).strict();
export const FacilityAssemblySchema=z.object({id:Uuid,recipe:z.string().min(1).max(200),
  /** Checked by the rules, so a newer producer gets a named refusal rather than a schema error. */
  rulesVersion:z.number().int().positive().safe(),dependencySha256:Sha,completedAt:Time,assessmentIds:z.array(Uuid).max(4096),
}).strict();
export const FacilityContributionRecordSchema=z.object({id:RecordIdSchema,revision:z.number().int().positive().safe(),
  fields:RecordFieldsSchema,
  /** Exactly the venue's explicit outside identities (`facilityAliases`); names and proximity never join venues. */
  aliases:Ids(0,64),
  /** The verified readings this record rests on. */
  evidenceIds:Ids(0,4096),factEvidence:FacilityFactEvidenceSchema,
}).strict();
export const FacilityWithdrawalSchema=z.object({
  /** SOURCE_RETIRED: every source of the venue is retired. IDENTITY_ERROR: the venue should not exist as delivered.
   * A closure is status CLOSED, never a withdrawal. */
  kind:z.enum(['SOURCE_RETIRED','IDENTITY_ERROR']),requestId:Uuid,actorId:Uuid,reason:z.string().min(1).max(2000),
}).strict();
export const FacilitySourceSchema=z.object({sourceId:Uuid,sourceDocumentId:Uuid,sha256:Sha}).strict();
export const RockSuiteFacilityContributionSchema=z.object({
  schemaVersion:z.literal(1),contract:z.literal(FACILITY_CONTRIBUTION_CONTRACT),idempotencyKey:Uuid,
  /** The producer's permanent venue identity. */
  facilityId:Uuid,revision:z.number().int().positive().safe(),revisionId:Uuid,previousRevisionId:Uuid.nullable(),
  operation:z.enum(['UPSERT','WITHDRAW']),assembly:FacilityAssemblySchema,record:FacilityContributionRecordSchema,
  sources:z.array(FacilitySourceSchema).min(1).max(64),
  /** Automatic publication needs no approval; HUMAN references are verified with Platform when present. */
  approvals:z.array(ClimbApprovalReferenceSchema).max(500),
  withdrawal:FacilityWithdrawalSchema.optional(),
}).strict().superRefine((delivery,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if((delivery.revision===1)!==(delivery.previousRevisionId===null))issue('Invalid facility revision lineage');
  if(delivery.record.revision!==delivery.revision)issue('The record revision is the contribution revision');
  if((delivery.operation==='WITHDRAW')!==Boolean(delivery.withdrawal))issue('A withdrawal states its kind and authorization');
  if(delivery.operation==='WITHDRAW'&&delivery.revision===1)issue('Only an accepted facility can be withdrawn');
  if(!unique(delivery.sources.map(s=>s.sourceDocumentId)))issue('Each source version is listed once');
  if(delivery.record.fields.kind!=='CLIMBING_FACILITY')issue('A facility contribution carries one climbing facility');
  if(!ClimbingRecordSchema.safeParse({...delivery.record.fields,id:delivery.record.id,revision:delivery.record.revision}).success)
    issue('Invalid RockSuite Record');
});
export type RockSuiteFacilityContribution=z.infer<typeof RockSuiteFacilityContributionSchema>;

/** A new upsert broke a named facility rule. `reason` is stable: it names the rule a producer must satisfy. */
export class FacilityRulesRefusal extends Error{
  constructor(readonly reason:string){super(reason);this.name='FacilityRulesRefusal';}
}
type ExternalSource=FacilityDetails['externalIds'][number]['source'];
const Host=/^(?!www\.)(?=[a-z0-9.-]{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const Namespaced=/^[a-z0-9-]+:[^\x00-\x1f\x7f]+$/u;
/** The canonical form of each explicit outside identity, so the same venue always yields the same alias. */
export const FACILITY_EXTERNAL_ID_FORMS:Readonly<Record<ExternalSource,(id:string)=>boolean>>={
  // The /gyms/gym/<slug> listing slug.
  ROCK_CLIMBING_PORTUGAL:id=>/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id),
  OSM:id=>/^(?:node|way|relation)\/[1-9][0-9]{0,18}$/u.test(id),
  // The operator's website host (lowercase, no scheme, port, path or leading www.), or its own Instagram profile.
  OPERATOR:id=>Host.test(id)||/^instagram:[a-z0-9._]{1,30}$/u.test(id),
  // <directory>:<listing key as the directory shows it>, e.g. cruxcoach:Trama Plural:Tension.
  BOARD_DIRECTORY:id=>Namespaced.test(id),
  OTHER:id=>Namespaced.test(id),
};
const sameSet=(a:readonly string[],b:readonly string[])=>a.length===b.length&&unique(a)&&new Set([...a,...b]).size===a.length;

/** Facility rules v1. Historical envelopes stay decodable; a withdrawal is not a reading and skips the rules. */
export function validateFacilityContribution(raw:unknown):RockSuiteFacilityContribution{
  const delivery=RockSuiteFacilityContributionSchema.parse(raw);
  if(delivery.operation==='WITHDRAW')return delivery;
  const require=(condition:unknown,reason:string)=>{if(!condition)throw new FacilityRulesRefusal(reason);};
  require(delivery.assembly.rulesVersion===FACILITY_RULES_VERSION,'facility_rules_version_required');
  const {fields,evidenceIds,factEvidence,aliases}=delivery.record,facility=fields.facility!;
  const evidence=new Set(evidenceIds),completed=Date.parse(delivery.assembly.completedAt);
  // No source text or images are copied: accessNotes and openingHours are short paraphrases.
  require(fields.media.length===0&&fields.description==='','facility_copied_content_not_allowed');
  require(fields.stage==='DEVELOPMENT_STARTED'&&!fields.generated&&!fields.sources.length&&!fields.establishment.length&&
    !fields.characteristics.length&&!fields.discoveryOrigins?.length&&!fields.ratings&&!fields.sourceResolution&&!fields.verification&&!fields.information&&
    !fields.presentation&&fields.printedLabel==null&&fields.variantOfId==null,'facility_record_shape');
  require(fields.name.length>0,'facility_name_required');
  const spatial=fields.spatial;
  require(spatial.point&&['PRECISE','APPROXIMATE'].includes(spatial.precision)&&spatial.horizontalUncertaintyMetres!==null,
    'facility_position_required');
  require(spatial.evidenceIds.length&&spatial.evidenceIds.every(id=>evidence.has(id)),'facility_position_evidence_required');
  require(facility.references.length>0,'facility_reference_required');
  require(facility.references.every(r=>Date.parse(r.checkedAt)<=completed),'facility_reference_time_invalid');
  require(facility.externalIds.length>0,'facility_external_id_required');
  require(facility.externalIds.every(ref=>FACILITY_EXTERNAL_ID_FORMS[ref.source](ref.id)),'facility_external_id_format');
  require(sameSet(aliases,facilityAliases({facility})),'facility_alias_not_explicit');
  require(Object.values(factEvidence).every(ids=>(ids??[]).every(id=>evidence.has(id))),'facility_evidence_unbound');
  // Status and access each come from evidence, or stay UNKNOWN (allowed; the venue then stays unlisted).
  require(facility.status==='UNKNOWN'||factEvidence.status?.length,'facility_status_evidence_required');
  require(facility.access==='UNKNOWN'||factEvidence.access?.length,'facility_access_evidence_required');
  if(facility.verifiedAt!==null){
    // The checkedAt of the newest verified reading that established both status and access.
    const verified=Date.parse(facility.verifiedAt);
    require(facility.status!=='UNKNOWN'&&facility.access!=='UNKNOWN'&&verified<=completed&&
      facility.references.some(r=>Date.parse(r.checkedAt)===verified),'facility_verification_unsupported');
  }
  return delivery;
}

export const RockSuiteFacilityReceiptSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.facility-receipt.v1'),
  id:Uuid,idempotencyKey:Uuid,payloadSha256:Sha,facilityId:Uuid,recordId:RecordIdSchema,
  revision:z.number().int().positive().safe(),revisionId:Uuid,operation:z.enum(['UPSERT','WITHDRAW']),
  outcome:z.enum(['CREATED','UPDATED','UNCHANGED','WITHDRAWN']),recordRevision:z.number().int().positive().safe(),
  /** Listed publicly: open, admitting the public (day pass, booking or open membership) and not archived. */
  published:z.boolean(),receivedAt:Time,through:z.string().regex(/^\d+$/u),
}).strict();
export type RockSuiteFacilityReceipt=z.infer<typeof RockSuiteFacilityReceiptSchema>;
/** The owner asks the producer to seal the exact payload it received, on the producer's climb seal endpoint. */
export const FacilitySealRequestSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.facility-seal.request.v1'),
  idempotencyKey:Uuid,payloadSha256:Sha}).strict();
export const RockSuiteFacilitySealSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.facility-seal.v1'),
  idempotencyKey:Uuid,payloadSha256:Sha,assemblyId:Uuid,dependencySha256:Sha,generatedAt:Time,expiresAt:Time,evidenceSha256:Sha,
}).strict();
export const FacilitySnapshotEntrySchema=z.object({id:RecordIdSchema,revision:z.number().int().positive().safe(),record:ClimbingRecordSchema,
  /** Alias rows plus the aliases of the venue's current externalIds: both are its explicit identity. */
  aliases:z.array(RecordIdSchema).max(4096),
  contributions:z.array(z.object({key:RecordIdSchema,revision:z.number().int().nonnegative().safe(),withdrawn:z.boolean()}).strict()).max(4096),
  createdByHuman:z.boolean(),
  /** What people corrected: record fields, and the facility properties within `facility`. */
  corrected:z.object({fields:z.array(z.string().max(100)).max(100),facility:z.array(z.enum(FACILITY_PROPERTIES as [string,...string[]])).max(32)}).strict(),
}).strict();
export const FacilityHeadSchema=z.object({facilityId:Uuid,recordId:RecordIdSchema,revision:z.number().int().positive().safe(),
  revisionId:Uuid,operation:z.enum(['UPSERT','WITHDRAW'])}).strict();
/** Every CLIMBING_FACILITY (archived included) and every accepted head, so the producer attaches by explicit identity. */
export const FacilitySnapshotSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('rocksuite.facility-snapshot.v1'),
  rulesVersion:z.literal(FACILITY_RULES_VERSION),through:z.string().regex(/^\d+$/u),
  facilities:z.array(FacilitySnapshotEntrySchema).max(20000),heads:z.array(FacilityHeadSchema).max(20000),
}).strict();
export type FacilitySnapshot=z.infer<typeof FacilitySnapshotSchema>;
/** Whether an accepted venue is publicly listed (the unchanged visibility rule). */
export function publishedFacility(record:{stage:string;facility?:FacilityDetails|undefined}):boolean{
  return record.stage!=='ARCHIVED'&&publicClimbingFacility(record.facility);
}
