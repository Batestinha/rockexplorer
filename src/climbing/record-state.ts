import {NoticeCitationSchema,type NoticeCitation} from './notice-citation.js';
export {NoticeCitationSchema} from './notice-citation.js';
export {checkGuideVariant,GuideVariantSchema} from './guide-variant.js';
import {currentDevelopmentStage} from './retired-stage.js';
import {TopoPresentationSchema} from '../model.js';
import {z} from 'zod';
import {emptyFacility,FacilityDetailsSchema,FACILITY_PROPERTIES,type FacilityDetails,type FacilityProperty} from './facility.js';
import {normalizeGrade,statesProject,PROJECT_GRADE_VALUE} from './grade-normalize.js';
import {convertRouteGrade} from './route-grades.js';
import {isClimb,isRopedClimb} from './roped-model.js';
import {RatingAuthoritySchema,resolveRatings,type RatingAuthority} from './ratings.js';
import {StatedGradeSchema,type StatedGrade} from './route-grades.js';
import {resolveSourceFields,PublicationDateSchema} from './source-resolution.js';
import {MediaSnapshotContentSchema} from './media.js';
import {ProblemLifecycleCommandSchema} from './problem-command.js';
import {PhotoOrderCommandSchema} from './topo-numbering.js';
import {assertClimbingCharacteristics} from './characteristic-registry.js';
import {CharacteristicMutationValueSchema} from './characteristics.js';
import {PositionCommandSchema,StageCommandSchema,GeometryCommandSchema,ReparentCommandSchema,RadiusCommandSchema,ExplorationCommandSchema,CreatePlaceCommandSchema} from './place-command.js';
import {MediaReferenceSchema,ClimbingRecordSchema,RecordFieldsSchema,EditableRecordFieldsSchema,RecordIdSchema,RecordPatchSchema,RevisionSchema,
  PointSchema,PolygonSchema,DevelopmentStageSchema,type ClimbingRecord,type RecordFields,type RecordPatch,type Obsolete} from './model.js';
import {isLegacyContribution,ProducerMarkSchema,type ProducerMark} from './obsolete.js';
import {canonicalValue} from './canonical-value.js';
import {servesParkingOnly} from './shared-parking.js';
export {servesParkingOnly} from './shared-parking.js';
import {ConfirmationSchema,StoredUnverifiedReadingSchema,UnverifiedPathSchema,confirmationValueSha256,deriveVerification,fieldVerification,pathKey,
  unverifiedPathIssue,pathValue,statesPath,type Confirmation,type MarkableField,type MarkingClaim} from './unverified.js';

const FieldSchema=EditableRecordFieldsSchema.keyof();
export const ContributionSchema=z.object({
  key:RecordIdSchema,revision:RevisionSchema,withdrawn:z.boolean(),
  fields:RecordFieldsSchema,claimIds:z.array(RecordIdSchema).max(4096),
  publicationDate:PublicationDateSchema.nullable().optional(),
  assertedFields:z.array(RecordFieldsSchema.keyof()).max(100).optional(),
  /** The producer's unverified readings for this contribution, with when the owner first received each mark. */
  unverified:z.array(StoredUnverifiedReadingSchema).min(1).max(100).optional(),
  /** Owner disposition for a validated contribution eligible for marked public review. */
  markedReview:z.object({requestId:z.string().uuid()}).strict().optional(),
}).strict().superRefine(({fields,claimIds},ctx)=>{
  const info=fields.information;
  for(const entry of [...info?.gradeApplications??[],...info?.disciplines??[]]){
    if(!['ROUTE','PITCH'].includes(fields.kind)||!fields.sources.some(s=>s.sourceId===entry.sourceId)||
      !entry.evidenceIds.every(id=>claimIds.includes(id)))
      ctx.addIssue({code:'custom',message:'Bind route decisions to this route or pitch and its own source evidence'});
  }
  const application=info?.gradeApplications?.[0];
  if(application&&(application.baseline?.system!==fields.grade?.system||application.baseline?.value!==fields.grade?.value))
    ctx.addIssue({code:'custom',message:'Grade application does not match the stated source grade'});
});
export type Contribution=z.infer<typeof ContributionSchema>;
/** Historical snapshots predate public records. Decode their obsolete access
 * metadata without changing the retained snapshot or any protected media. New
 * commands use ClimbingRecordSchema and cannot create a private record. */
export function publicRecordState(value:unknown):unknown{
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  const state=value as Record<string,unknown>;
  const fields=(raw:unknown)=>{
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;
    const value=raw as Record<string,unknown>;
    return {...value,...(value.stage!==undefined?{stage:currentDevelopmentStage(value.stage)}:{}),...(['PRIVATE','MEMBERS','PUBLIC'].includes(String(value.visibility))?{visibility:'PUBLIC'}:{}),
      ...(value.kind==='LOW_CLIFF'?{kind:'BOULDER'}:{}),
      ...(value.stage==='BUSTED'&&value.kind!=='SEARCH_AREA'?{stage:'ARCHIVED'}:{})};
  };
  const withoutVisibility=(raw:unknown)=>{
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;
    const {visibility:_,...rest}=raw as Record<string,unknown>;return {...rest,...(rest.stage!==undefined?{stage:currentDevelopmentStage(rest.stage)}:{}),...(rest.kind==='LOW_CLIFF'?{kind:'BOULDER'}:{})};
  };
  return {...state,...(state.beforeArchiveStage!==undefined?{beforeArchiveStage:currentDevelopmentStage(state.beforeArchiveStage)}:{}),record:fields(state.record),corrections:{...(withoutVisibility(state.corrections) as object),...((state.record as Record<string,unknown>|undefined)?.stage==='BUSTED'&&(state.record as Record<string,unknown>|undefined)?.kind!=='SEARCH_AREA'?{stage:'ARCHIVED'}:{})},
    ...(state.derivations?{derivations:withoutVisibility(state.derivations)}:{}),
    contributions:Array.isArray(state.contributions)?state.contributions.map(raw=>{
      if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;
      const claim=raw as Record<string,unknown>;return {...claim,fields:fields(claim.fields)};
    }):state.contributions,...(Array.isArray(state.priorEditions)?{priorEditions:state.priorEditions.map(raw=>{
      if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;
      const claim=raw as Record<string,unknown>;return {...claim,fields:fields(claim.fields)};
    })}:{})};
}
type OptionalRecordFields={[K in keyof RecordFields]?:RecordFields[K]|undefined};
// An owner decision, deliberately outside editable fields and producer resolution.
// Only the signed routeHistory amendment sets this. The immutable mutation holds the evidence.
export const RouteHistorySchema=z.object({
  status:z.enum(['DESTROYED','HISTORICAL']),reason:z.string().trim().min(1).max(1200),
  sourceId:RecordIdSchema,subjectId:RecordIdSchema,guide:z.string().min(1).max(500),
  original:z.string().regex(/^[0-9a-f]{64}$/),assessment:z.string().regex(/^[0-9a-f]{64}$/),
  request:z.string().uuid()
}).strict();
// Private owner decisions are independent of producer contributions. A V2
// replica retains the original photo identity even on older strict readers.
const digest=z.string().regex(/^[a-f0-9]{64}$/u);
// Keep decisions separate from media and provider snapshots. A changed
// reference invalidates display, without preventing a later provider update.
export const ArtworkDecisionSchema=z.object({
  recordId:RecordIdSchema,revision:RevisionSchema,mapId:RecordIdSchema,
  purpose:z.enum(['ROUTE_DIAGRAM','OVERVIEW','ACCESS_DRAWING','HISTORICAL','UNCLASSIFIED']),
  original:digest,assessment:digest,finding:digest,sourceId:z.string().uuid(),
  references:z.array(z.object({id:RecordIdSchema,assetId:RecordIdSchema,revision:RevisionSchema,
    hash:digest,source:MediaReferenceSchema.shape.source.unwrap()}).strict()).min(1).max(4096)
}).strict().superRefine(({references,mapId,sourceId},ctx)=>{
  if(new Set(references.map(m=>m.id)).size!==references.length||
    references.some(({source:s})=>s.role==='WEB'||s.mapId!==mapId||s.sourceId!==sourceId))
    ctx.addIssue({code:'custom',message:'Expected distinct PDF references from the assigned group'});
});
// A signed administrative finding is independent of every spatial field.
// Missing means unreviewed. UNKNOWN suppresses inherited and geometric guesses.
export const AdministrativeDecisionSchema=z.object({
  version:z.literal(1),recordId:RecordIdSchema,revision:RevisionSchema,
  status:z.enum(['ASSIGNED','MIXED','UNKNOWN']),
  members:z.array(z.object({country:z.string().regex(/^country:[A-Z]{2}$/u),
    region:z.string().regex(/^region:[a-zA-Z0-9:_.-]{1,120}$/u).nullable()}).strict()).max(32),
  original:digest,assessment:digest,sourceId:z.string().uuid(),request:z.string().uuid(),
  citation:z.string().trim().min(1).max(500),
}).strict().superRefine(({status,members},ctx)=>{
  const count=members.length;
  if((status==='UNKNOWN'?count!==0:status==='ASSIGNED'?count!==1:count<2)||
    new Set(members.map(m=>m.region??m.country)).size!==count||
    members.some(m=>!m.region&&members.some(n=>m!==n&&n.country===m.country)))
    ctx.addIssue({code:'custom',message:'Expected distinct administrative branches consistent with status'});
});
// Owner-only evidence. Neither editor patches nor source contributions can
// manufacture a facility association by adding a field to a climbing record.
const facilityHash=z.string().regex(/^[a-f0-9]{64}$/u);
const facilityText=z.string().min(1).max(4000);
const regionalParkingSchema=z.object({
  recordId:z.string().uuid(),revision:RevisionSchema,request:z.string().uuid(),
  regionId:z.string().uuid(),targetId:z.string().uuid(),kind:z.enum(['AREA','SECTOR']),
  witnessId:z.string().uuid(),identity:facilityHash,assessment:facilityHash,basis:facilityHash,
  sourceId:z.string().uuid(),documentId:z.string().uuid(),guide:facilityText,original:facilityHash,
  origin:z.object({revision:RevisionSchema,digest:facilityHash}).strict(),
  history:z.object({text:facilityText,assessment:facilityHash,guide:facilityText.optional(),original:facilityHash.optional()}).strict(),
  visiting:z.object({text:facilityText,assessment:facilityHash,status:z.literal('UNKNOWN')}).strict(),
}).strict();
// These are display annotations, never substitute media or provider corrections.
const MapPresentationSchema=z.object({
  recordId:RecordIdSchema,revision:RevisionSchema,mapId:RecordIdSchema,
  original:digest,assessment:digest,finding:digest,
  references:z.array(z.object({id:RecordIdSchema,assetId:RecordIdSchema,revision:RevisionSchema,hash:digest,
    source:MediaReferenceSchema.shape.source.unwrap().refine(s=>s.role!=='WEB')}).strict()).min(1).max(64),
  display:z.object({
    preferredFigure:RecordIdSchema.nullable(),
    folios:z.array(z.object({pageId:RecordIdSchema,printedPage:z.number().int().safe().positive()}).strict()).max(64),
    rendition:z.object({assetId:z.string().uuid(),hash:digest,pageId:RecordIdSchema,
      crop:z.tuple([z.number(),z.number(),z.number(),z.number()]).refine(([x,y,w,h])=>
        x>=0&&y>=0&&w>0&&h>0&&x+w<=1+1e-9&&y+h<=1+1e-9)}).strict().nullable()
  }).strict()
}).strict();
export type RecordState={mapPresentations?:z.infer<typeof MapPresentationSchema>[]|undefined;
 regionalParking?:z.infer<typeof regionalParkingSchema>|undefined;
 administrative?:z.infer<typeof AdministrativeDecisionSchema>|undefined;documentaryPhotos?:ClimbingRecord['media']|undefined;routeHistory?:z.infer<typeof RouteHistorySchema>|undefined;record:ClimbingRecord;createdByHuman:boolean;generatedByOwner?:boolean|undefined;derivedAccessId?:string|undefined;
 artworkPurposes?:z.infer<typeof ArtworkDecisionSchema>[]|undefined;
 noticeCitations?:NoticeCitation[]|undefined;
 hierarchyBasis?:string|undefined;
 ratingAuthority?:RatingAuthority|undefined;startingGrade?:StatedGrade|null|undefined;
 contributions:Contribution[];priorEditions?:Contribution[]|undefined;derivations?:OptionalRecordFields|undefined;corrections:OptionalRecordFields;
 providerMedia?:z.infer<typeof MediaSnapshotContentSchema>[]|undefined;suppressedMediaIds?:string[]|undefined;
 beforeArchiveStage?:Exclude<ClimbingRecord['stage'],'ARCHIVED'>|undefined;
 /** The producer withdrew this climb until it is complete again (PENDING_COMPLETION). Hidden, people's work kept. */
 pendingCompletion?:{requestId:string}|undefined;
 /** A delivery that still needs a person. The stored record is pending and absent from the viewer. */
 reviewHold?:{requestId:string}|undefined;
 /** A later delivery for a record that is already public. The stored record stays the last accepted snapshot. */
 pendingUpdate?:{requestId:string;contribution:Contribution}|undefined;
 /** Edits made while an accepted record has a pending delivery. They stay off the published snapshot until submit. */
 pendingCorrections?:OptionalRecordFields|undefined;
 /** The gym properties people changed in their `facility` correction; the sources keep the rest current. Absent with a
  * facility correction (a person-created venue, or a correction from before 2026-11-19): the whole correction wins. */
 facilityCorrections?:FacilityProperty[]|undefined;
 /** Producer announcements on current contributions (rocksuite.climb-obsolete.v1), cleared by the next delivery. */
 producerMarks?:ProducerMark[]|undefined;
 /** People's confirmations of unverified shown values (Rockdev CONFIRM), each bound to the value it confirmed. */
 confirmations?:Confirmation[]|undefined};
export const RecordStateSchema:z.ZodType<RecordState,z.ZodTypeDef,unknown>=z.preprocess(publicRecordState,z.object({
  regionalParking:regionalParkingSchema.optional(),
  noticeCitations:z.array(NoticeCitationSchema).max(64).optional(),
  artworkPurposes:z.array(ArtworkDecisionSchema).max(4096).optional(),
  administrative:AdministrativeDecisionSchema.optional(),
  mapPresentations:z.array(MapPresentationSchema).min(1).max(4096).optional(),
  documentaryPhotos:z.array(MediaReferenceSchema).min(1).max(4096).optional(),
  routeHistory:RouteHistorySchema.optional(),
  record:ClimbingRecordSchema,createdByHuman:z.boolean(),
  ratingAuthority:RatingAuthoritySchema.optional(),startingGrade:StatedGradeSchema.nullable().optional(),
  generatedByOwner:z.boolean().optional(),
  derivedAccessId:RecordIdSchema.optional(),
  hierarchyBasis:z.string().optional(),
  contributions:z.array(ContributionSchema).max(4096),
  priorEditions:z.array(ContributionSchema).max(4096).optional(),
  // Owner-computed grouping is neither a source assertion nor a human edit.
  derivations:RecordFieldsSchema.partial().strict().optional(),
  // Presence of a key is the override. Null is a meaningful human correction.
  corrections:RecordFieldsSchema.partial().strict(),
  providerMedia:z.array(MediaSnapshotContentSchema).max(4096).optional(),
  suppressedMediaIds:z.array(RecordIdSchema).max(4096).optional(),
  beforeArchiveStage:DevelopmentStageSchema.exclude(['ARCHIVED']).optional(),
  pendingCompletion:z.object({requestId:z.string().uuid()}).strict().optional(),
  reviewHold:z.object({requestId:z.string().uuid()}).strict().optional(),
  pendingUpdate:z.object({requestId:z.string().uuid(),contribution:ContributionSchema}).strict().optional(),
  pendingCorrections:RecordFieldsSchema.partial().strict().optional(),
  facilityCorrections:z.array(FacilityDetailsSchema.innerType().keyof()).max(32).optional(),
  producerMarks:z.array(ProducerMarkSchema).max(4096).optional(),
  confirmations:z.array(ConfirmationSchema).max(100).optional(),
}).strict().superRefine((state,ctx)=>{
  if(state.regionalParking&&(state.record.kind!=='PARKING'||state.regionalParking.recordId!==state.record.id||
    state.regionalParking.revision>state.record.revision))
    ctx.addIssue({code:'custom',message:'Wrong parking identity or revision'});
  if(state.noticeCitations&&(state.noticeCitations.some(c=>c.recordId!==state.record.id)||
    new Set(state.noticeCitations.map(c=>c.ruleId)).size!==state.noticeCitations.length))
    ctx.addIssue({code:'custom',message:'Wrong owner or duplicate access citation'});
  const maps=state.mapPresentations;
  if(maps&&(!['REGION','AREA','SECTOR'].includes(state.record.kind)||
     maps.filter(m=>m.display.preferredFigure).length>1||new Set(maps.map(m=>m.mapId)).size!==maps.length||
     maps.some(m=>m.recordId!==state.record.id||m.revision>state.record.revision||
       m.references.some(ref=>ref.source.mapId!==m.mapId))))
    ctx.addIssue({code:'custom',message:'Wrong owner, duplicate group or competing preferred map'});
  if(state.artworkPurposes&&(!['REGION','AREA','SECTOR'].includes(state.record.kind)||
    state.artworkPurposes.some(a=>a.recordId!==state.record.id||a.revision>state.record.revision)||
    new Set(state.artworkPurposes.map(a=>a.mapId)).size!==state.artworkPurposes.length))
    ctx.addIssue({code:'custom',message:'Wrong artwork subject, duplicate group or future revision'});
  if(state.administrative&&(!['REGION','AREA','SECTOR'].includes(state.record.kind)||
    state.record.id!==state.administrative.recordId||state.administrative.revision>state.record.revision))
    ctx.addIssue({code:'custom',message:'Wrong administrative subject or revision'});
  const role=(m:ClimbingRecord['media'][number])=>m.documentaryPhoto&&m.id!==m.assetId;
  if(state.record.media.some(role)||state.corrections.media?.some(role))ctx.addIssue({code:'custom',message:'Guide roles require separate owner evidence'});
  if(!state.documentaryPhotos)return;
  const ids=new Set<string>();
  const media=[...state.record.media];
  for(const entry of state.documentaryPhotos){
    const {documentaryPhoto,visibility:_,...original}=entry;
    const i=media.findIndex(m=>m.id===entry.id);
    const {visibility:choice,...current}=media[i]??{};
    if(!role(entry)||ids.has(entry.id)||i<0||canonicalValue(original)!==canonicalValue(current)) {
      ctx.addIssue({code:'custom',message:'Unmatched documentary asset'});
      return;
    }
    ids.add(entry.id);
    media[i]={...media[i]!,documentaryPhoto};
  }
  if(!ClimbingRecordSchema.safeParse({...state.record,media}).success)
    ctx.addIssue({code:'custom',message:'Invalid documentary binding or overlapping topo'});
}));
const validateEdit=(edit:{patch:RecordPatch;reset:(keyof RecordFields)[]},ctx:z.RefinementCtx)=>{
  if(!Object.keys(edit.patch).length&&!edit.reset.length)ctx.addIssue({code:'custom',message:'An edit must change a field'});
  if(new Set(edit.reset).size!==edit.reset.length||edit.reset.some(key=>Object.hasOwn(edit.patch,key)))
    ctx.addIssue({code:'custom',message:'A field can be changed or reset once per edit'});
};
export const EditSchema=z.object({mutationId:z.string().uuid(),expectedRevision:RevisionSchema,
  patch:EditableRecordFieldsSchema.partial().strict(),reset:z.array(FieldSchema).max(32),
}).strict().superRefine(validateEdit);
export type Edit=z.infer<typeof EditSchema>;
/** A person's observation is distinct from editing an imported source claim.
 * The owner supplies its identity, actor citation and ordering at commit time. */
export const FieldObservationSchema=z.object({
  origin:z.enum(['FIELD','DEVELOPMENT']),presence:z.enum(['PRESENT','ABSENT','UNKNOWN']),
  position:PointSchema.nullable(),horizontalUncertaintyMetres:z.number().finite().nonnegative().max(20_000_000).nullable(),
  containingArea:PolygonSchema.nullable(),boulderingPresence:z.literal('AT_LEAST_ONE').optional(),
  observedAt:z.string().datetime({offset:true}),stage:DevelopmentStageSchema.optional(),
}).strict().superRefine((value,ctx)=>{
  if(!value.position&&value.horizontalUncertaintyMetres!==null)ctx.addIssue({code:'custom',message:'An accuracy needs a measured point'});
  if(value.boulderingPresence&&(value.presence!=='PRESENT'||!value.containingArea))ctx.addIssue({code:'custom',message:'Area presence needs a stated boundary'});
  if(value.stage==='DEVELOPMENT_ADVANCED'&&value.presence!=='PRESENT'||value.stage==='BUSTED'&&value.presence!=='ABSENT')
    ctx.addIssue({code:'custom',message:'Development stage and observed presence must agree'});
});
export const ObserveSchema=z.object({mutationId:z.string().uuid(),expectedRevision:RevisionSchema,observation:FieldObservationSchema}).strict();
export type Observe=z.infer<typeof ObserveSchema>;
export const ClimbingCommandSchema=z.discriminatedUnion('operation',[
  z.object({operation:z.literal('CREATE'),record:ClimbingRecordSchema}).strict(),
  z.object({operation:z.literal('EDIT'),id:RecordIdSchema,edit:EditSchema.innerType().omit({mutationId:true}).superRefine(validateEdit)}).strict(),
  z.object({operation:z.literal('OBSERVE'),id:RecordIdSchema,observation:ObserveSchema.omit({mutationId:true})}).strict(),
  /** A person confirms unverified shown values without changing them (rocksuite.editor-command.v2, 2.6.0). */
  z.object({operation:z.literal('CONFIRM'),id:RecordIdSchema,expectedRevision:RevisionSchema,
    paths:z.array(UnverifiedPathSchema).min(1).max(100)}).strict(),
  /** Submit a pending delivery. Saving an edit does not do this. rockdev.review.accept, not rockdev.curate. */
  z.object({operation:z.literal('ACCEPT_REVIEW'),id:RecordIdSchema,expectedRevision:RevisionSchema}).strict(),
  PositionCommandSchema,StageCommandSchema,GeometryCommandSchema,ReparentCommandSchema,RadiusCommandSchema,ExplorationCommandSchema,CreatePlaceCommandSchema,
  ProblemLifecycleCommandSchema,PhotoOrderCommandSchema,
]);
// Keep the full input, output and ZodEffects shape without expanding the entire record through every command in the declaration.
type ClimbingCommandBatchObject=z.ZodObject<{
  mutationId:z.ZodString;reason:z.ZodOptional<z.ZodString>;commands:z.ZodArray<typeof ClimbingCommandSchema>;
},'strict'>;
export const ClimbingCommandBatchSchema:z.ZodEffects<ClimbingCommandBatchObject>=z.object({
  mutationId:z.string().uuid(),reason:z.string().max(2000).optional(),commands:z.array(ClimbingCommandSchema).min(1).max(101)}).strict()
  .refine(batch=>new Set(batch.commands.map(command=>command.operation==='CREATE'?command.record.id:command.id)).size===batch.commands.length,
    'A batch changes each identity once');
export type ClimbingCommandBatch=z.infer<typeof ClimbingCommandBatchSchema>;
/** Annotated: the inferred declaration outgrew what tsc serializes once records gained approach passages (2.8.0). */
export type EditorCommandV2={contract:'rocksuite.editor-command.v2';command:ClimbingCommandBatch};
export const EditorCommandV2Schema:z.ZodType<EditorCommandV2,z.ZodTypeDef,unknown>=z.object({contract:z.literal('rocksuite.editor-command.v2'),command:ClimbingCommandBatchSchema}).strict();
export const MergeSchema=z.object({mutationId:z.string().uuid(),sourceId:RecordIdSchema,targetId:RecordIdSchema,
  expectedSourceRevision:RevisionSchema,expectedTargetRevision:RevisionSchema,
  choices:z.record(FieldSchema,z.enum(['SOURCE','TARGET'])),
}).strict().refine(value=>value.sourceId!==value.targetId,'A merge needs two different identities');
export type Merge=z.infer<typeof MergeSchema>;

/** Stable serialization for equality, idempotency and change detection. */
export {canonicalValue} from './canonical-value.js';
export class CoreConflict extends Error{
  constructor(readonly code:'REVISION_CONFLICT'|'DELIVERY_CONFLICT'|'SOURCE_REVISION_CONFLICT',message:string){super(message);}
}
/** Earlier dated editions still assert facts omitted by a later edition. A
 * revision within an edition replaces its previous extraction; withdrawing the
 * source removes all its editions from resolution, without deleting evidence. */
function retainedEditions(current:readonly Contribution[],history:readonly Contribution[]):Contribution[]{
  const latest=new Map(current.map(c=>[c.key,c])),editions=new Map<string,Contribution>();
  for(const c of history){
    if(c.withdrawn||!c.publicationDate||c.publicationDate===latest.get(c.key)?.publicationDate)continue;
    const key=canonicalValue([c.key,c.publicationDate]),previous=editions.get(key);
    if(!previous||c.revision>previous.revision)editions.set(key,c);
  }
  const values=[...editions.values()].sort((a,b)=>a.key.localeCompare(b.key)||a.revision-b.revision);
  if(values.length>4096)throw new CoreConflict('DELIVERY_CONFLICT','Too many retained source editions');
  return values;
}
function activeSourceEditions(state:RecordState):Contribution[]{
  const current=state.contributions.filter(c=>!c.withdrawn),keys=new Set(current.map(c=>c.key));
  return [...current,...(state.priorEditions??[]).filter(c=>keys.has(c.key)&&!c.withdrawn&&!c.markedReview)]
    .sort((a,b)=>a.key.localeCompare(b.key)||b.revision-a.revision);
}
/** The source a contribution belongs to: the RockSuite key names it, otherwise the contribution's stated source. */
const contributionSourceId=(c:Contribution)=>/^rocksuite(?:-facility)?:([0-9a-f-]{36}):/u.exec(c.key)?.[1]??c.fields.sources[0]?.sourceId??'unknown';
/** Marks the shown values that are unverified readings (deriveVerification) and validates the record. Grades compare in
 * the owner's normalized spelling, as the record shows them. */
function verified(state:RecordState,active:readonly Contribution[],record:Record<string,unknown>):ClimbingRecord{
  const claims:MarkingClaim[]=active.map(c=>({key:c.key,sourceId:contributionSourceId(c),assertedFields:c.assertedFields,unverified:c.unverified,
    fields:c.fields.grade?{...c.fields,grade:resolveClimbingGrade(c.fields).grade}:c.fields}));
  const verification=claims.some(c=>c.unverified?.length)?deriveVerification({record:record as ClimbingRecord,claims,
    corrections:state.corrections,confirmations:state.confirmations}):undefined;
  const {verification:_previous,...rest}=record;
  const pending=verification?.unverified.some(entry=>active.some(c=>c.markedReview&&
    c.unverified?.some(mark=>pathKey(mark)===pathKey(entry))&&
    entry.sourceIds.includes(contributionSourceId(c))));
  return ClimbingRecordSchema.parse({...rest,...(verification?{verification}:{}),
    ...(pending&&rest.review!=='PENDING'?{review:'MARKED_PENDING'}:{})});
}
/** Owner-issued GUIDE_SKETCH parking estimates (2.6.7): off by default and in every app. Readers before 2.6.6, Rockingest's
 * assembler bundle among them, refuse that basis, so the owner turns them on only with CLIMBING_SKETCH_PARKINGS, once every
 * reader accepts it (services/climbing-api/src/sketch-parkings.ts). Off, no resolution issues one and any issued is removed. */
let sketchParkingEstimates=false;
export function setSketchParkingEstimates(enabled:boolean){sketchParkingEstimates=enabled;}
/** A guide-map page's identity (2.8.9): its map, printed page and role (PAGE or FIGURE). Undefined for any other media. */
export function guideMapPage(media:{kind:string;source?:{mapId:string;page?:number;role:string}|null|undefined}){
  return media.kind==='SOURCE_MAP'&&media.source?media.source.mapId+'\0'+(media.source.page??'')+'\0'+media.source.role:undefined;
}
const sourceOwnedMedia=(media:ClimbingRecord['media'][number])=>media.kind==='GUIDE_DRAWING'||Boolean(media.documentaryPhoto);
/** Receipt-only assessment work cannot be originated by a generic source
 * projection, a human correction, or a facility. The authenticated climb
 * ledger owns it. This guard is about new input, not decoding saved states. */
export function assertNoPendingSourceAssessment(fields:Pick<RecordFields,'climb'|'container'>){
  if(fields.container?.guideMaps.status==='PENDING'||fields.climb?.processing?.some(work=>work.sourceAssessment))
    throw new CoreConflict('DELIVERY_CONFLICT','Pending source assessments require a signed climb delivery');
}
function currentSourceAssessments(fields:RecordFields,stated:RecordFields|undefined,id:string){
  const required=(stated?.climb?.processing??[]).filter(work=>work.sourceAssessment);
  if(fields.climb&&(required.length||fields.climb.processing?.some(work=>work.sourceAssessment))){
    if(required.some(work=>work.sourceAssessment!.sectorId!==fields.climb!.sectorId))
      throw new CoreConflict('DELIVERY_CONFLICT','A pending source assessment must be reassessed before changing its sector');
    if(required.some(work=>work.element==='location')&&
      (fields.kind!==stated?.kind||fields.parentId!==stated?.parentId||fields.climb.rockId!==stated?.climb?.rockId))
      throw new CoreConflict('DELIVERY_CONFLICT','A pending source location must be reassessed before changing its physical cliff');
    // People may edit other climb fields. Receipt-only work follows the
    // selected current source, never a stale copy of an earlier correction.
    const shown=fields.climb.processing??[],other=shown.filter(work=>!work.sourceAssessment);
    if(other.some(work=>required.some(source=>source.key===work.key)))
      throw new CoreConflict('DELIVERY_CONFLICT','A correction cannot reuse a pending source assessment identity');
    if(canonicalValue(shown.filter(work=>work.sourceAssessment))!==canonicalValue(required))
      fields.climb={...fields.climb,processing:[...other,...required]};
  }
  const sourceMap=stated?.container?.guideMaps;
  if(sourceMap?.status==='PENDING'&&(fields.kind!=='SECTOR'||sourceMap.source.sectorId!==id))
    throw new CoreConflict('DELIVERY_CONFLICT','A pending guide map belongs to its source sector');
  if(fields.container&&(fields.container.guideMaps.status==='PENDING'||sourceMap?.status==='PENDING')){
    if(sourceMap)fields.container={...fields.container,guideMaps:sourceMap};
    else delete fields.container; // no invented absence after its only source withdraws
  }
}

export function resolveRecordState(state:RecordState):ClimbingRecord{
  const current=state.contributions.filter(c=>!c.withdrawn).sort((a,b)=>a.key.localeCompare(b.key));
  // A served-by contribution (servesParkingOnly) never resolves a field: it only adds its sectors and credit below.
  const active=activeSourceEditions(state).filter(c=>!servesParkingOnly(c));
  const servedBy=current.filter(servesParkingOnly);
  // Resolution is deterministic and does not depend on transport arrival order.
  // Conflicting source values remain in contributions; a correction selects one.
  const {id:_id,revision:_revision,...base}=state.record;
  const resolution=active.length?resolveSourceFields(active,base):undefined,stated=resolution?.fields;
  // Display grouping can fill an unstated parent/boundary, but cannot overwrite
  // a later source-stated identity, stage or geometry. Retain the derivation so
  // withdrawing that source can restore independently generated owner work.
  const assembled=active.some(c=>c.key.startsWith('rocksuite:'));
  const retainedHierarchy=state.hierarchyBasis===canonicalValue(current.map(c=>[c.key,c.revision]))&&state.derivations?
    Object.fromEntries(['parentId','climb'].filter(key=>Object.hasOwn(state.derivations!,key)).map(key=>[key,state.derivations![key as keyof RecordFields]])):{};
  const completed=assembled?{...stated,...retainedHierarchy}:stated&&!stated.generated&&!state.derivedAccessId?{
    ...state.derivations,...stated,
    ...(stated.parentId===null&&state.derivations?.parentId?{parentId:state.derivations.parentId}:{}),
    ...(!stated.spatial.point&&!stated.spatial.footprint&&state.derivations?.spatial?{spatial:state.derivations.spatial}:{}),
  }:{...stated,...state.derivations};
  const fields=RecordFieldsSchema.parse({...base,...completed,...state.corrections});
  // A media correction can choose visibility without replacing the source's current illustrations or documentary photos.
  if(Object.hasOwn(state.corrections,'media')&&stated){
    const chosen=new Map((state.corrections.media??[]).filter(m=>sourceOwnedMedia(m)&&m.visibility).map(m=>[m.id,m.visibility]));
    fields.media=[...fields.media.filter(m=>!sourceOwnedMedia(m)),
      ...stated.media.filter(sourceOwnedMedia).map(m=>chosen.has(m.id)?{...m,visibility:chosen.get(m.id)}:m)];
  }
  if(state.facilityCorrections&&state.corrections.facility&&stated?.facility)
    fields.facility=correctedFacility(stated.facility,state.corrections.facility,state.facilityCorrections);
  fields.sourceResolution={unresolved:(resolution?.unresolved??[]).filter(key=>!Object.hasOwn(state.corrections,key)||
    key==='facility'&&Boolean(state.facilityCorrections))};
  // Retained sections belong to whoever states the line: a contribution that states a
  // line without sections (an import whose network was unavailable) clears sections it
  // stated earlier instead of keeping ones that no longer reproduce the line.
  if(Object.hasOwn(state.corrections,'spatial')||stated&&!stated.parkingEstimate)delete fields.parkingEstimate;
  // A parking the guide only draws (user 2026-11-20) is placed by calibrating the drawing and delivered at SKETCH precision.
  // The owner marks it estimated, so every reader that shows a parking estimate shows this one too (once readers accept it).
  if(sketchParkingEstimates&&fields.kind==='PARKING'&&fields.spatial.point&&fields.spatial.precision==='SKETCH'&&fields.spatial.evidenceIds.length)
    fields.parkingEstimate={basis:'GUIDE_SKETCH',evidenceIds:[...new Set(fields.spatial.evidenceIds)].sort().slice(0,256)};
  else if(fields.parkingEstimate?.basis==='GUIDE_SKETCH')delete fields.parkingEstimate;
  if(Object.hasOwn(state.corrections,'line')&&!Object.hasOwn(state.corrections,'pathSections'))delete fields.pathSections;
  if(stated&&!Object.hasOwn(stated,'pathSections')&&!Object.hasOwn(state.corrections,'pathSections')&&!Object.hasOwn(state.derivations??{},'pathSections'))delete fields.pathSections;
  for(const field of ['roped','route','pitch','cliff','facility','climb','rock','container','approachClassification','approachNotStated','information'] as const)if(stated&&!Object.hasOwn(stated,field)&&!Object.hasOwn(state.corrections,field)&&(assembled||!Object.hasOwn(state.derivations??{},field)))delete fields[field];
  if(active.length){
    if(!Object.hasOwn(state.corrections,'sources'))fields.sources=[...active,...servedBy].flatMap(c=>c.fields.sources)
      .filter((s,i,all)=>all.findIndex(other=>other.sourceId===s.sourceId&&other.subjectId===s.subjectId)===i);
    // A parking belongs to every sector it serves (user 2026-11-05): the sectors a served-by source names are added, not a
    // conflict. A person's choice of sectors stands.
    if(fields.kind==='PARKING'&&servedBy.length&&!Object.hasOwn(state.corrections,'sectorIds'))
      fields.sectorIds=[...new Set([...fields.sectorIds,...servedBy.flatMap(c=>c.fields.sectorIds)])];
    // Independent development observations supplement source observations. They
    // must not freeze the source's old coordinates or survive its retraction as
    // though an editor had independently observed them. An explicit correction
    // to an observation with the same ID still wins, including a withdrawal.
    fields.establishment=[...new Map([...active.flatMap(c=>c.fields.establishment),...state.corrections.establishment??[]]
      .map(evidence=>[evidence.id,evidence])).values()].sort((a,b)=>a.id.localeCompare(b.id));
  }else if(!state.createdByHuman&&!state.generatedByOwner){
    fields.establishment=state.corrections.establishment??[];fields.sources=[];
    if(!Object.hasOwn(state.corrections,'spatial'))fields.spatial={point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]};
    if(!Object.hasOwn(state.corrections,'description'))fields.description='';
    if(!Object.hasOwn(state.corrections,'characteristics'))fields.characteristics=[];
    if(!Object.hasOwn(state.corrections,'media'))fields.media=[];
    if(!Object.hasOwn(state.corrections,'grade'))fields.grade=null;
    for(const field of ['roped','route','pitch','cliff','facility','rock','container','approachClassification','information'] as const)if(!Object.hasOwn(state.corrections,field))delete fields[field];
    // A climb waiting to be complete again stays hidden even when people edited it; their corrections,
    // votes, aliases and history are kept and apply again when the producer restores the climb.
    if(state.pendingCompletion||!Object.keys(state.corrections).length)fields.stage='ARCHIVED';
    else if(!Object.hasOwn(state.corrections,'stage'))fields.stage='DEVELOPMENT_STARTED';
  }
  if(fields.kind==='CLIMBING_FACILITY'&&!fields.facility)fields.facility=emptyFacility();
  if(state.providerMedia?.length){
    const managed=new Set(state.providerMedia.flatMap(snapshot=>snapshot.assetIds)),suppressed=new Set(state.suppressedMediaIds??[]);
    const choices=new Map((state.corrections.media??[]).map(media=>[media.id,media]));
    const available=state.providerMedia.flatMap(snapshot=>snapshot.media).filter(media=>!suppressed.has(media.id)).map(media=>{
      const visibility=choices.get(media.id)?.visibility;
      return {...media,...(visibility?{visibility}:{})};
    });
    // 2.8.9 (e7 2026-11-21): a guide-map page the catalog provides is shown once, as the provider's. A contributed copy of the
    // same page (map, page, role) under its own id would repeat it and break the guide-figure rule (Altos Picos abc1837b:
    // d6c44b29 beside the provider's 49f143fa; 26 adopted records on 11-21). A page a person suppressed stays suppressed:
    // its copy does not stand in for it.
    const providerPages=new Set(state.providerMedia.flatMap(snapshot=>snapshot.media).flatMap(media=>{const key=guideMapPage(media);return key?[key]:[];}));
    const copied=(media:RecordFields['media'][number])=>{const key=guideMapPage(media);return key!==undefined&&providerPages.has(key);};
    fields.media=[...new Map([...fields.media.filter(media=>!managed.has(media.id)&&!copied(media)),...available].map(media=>[media.id,media])).values()];
    fields.presentation??={mediaOrder:[],numberingRevision:0,numberingPending:false,stableCode:null,photoId:null,documentId:null};
    if(fields.presentation){const ids=new Set(fields.media.map(media=>media.id)),order=fields.presentation.mediaOrder.filter(id=>ids.has(id));
      fields.presentation={...fields.presentation,mediaOrder:[...order,...fields.media.map(media=>media.id).filter(id=>!order.includes(id))]};}
  }
  // Only the owner writes an approach's terminal. Its generated extension, and any extension people have since edited
  // (adopted), follow the authored segments: the extension is always the last. A producer-classified (imported) approach
  // takes the owner's end too (user 2026-11-19: approaches end on the sector's border as it changes); without an owner
  // derivation it keeps whatever end its producer stated.
  const residentWalk=fields.kind==='APPROACH'&&fields.spatial.evidenceIds.includes('rockingest:walk:v1');
  if(residentWalk){
    delete fields.approachTerminal;
  }else if(fields.kind==='APPROACH'&&state.derivations?.approachTerminal){
    const terminal=state.derivations.approachTerminal,owned=new Set([...terminal.adoptedIds??[],...terminal.extensionId?[terminal.extensionId]:[]]);
    const authored=fields.segmentIds.filter(id=>!owned.has(id)),walk=[...authored,...terminal.adoptedIds??[]];
    // A cut computed for other segments (they changed since the owner's last pass) is not shown: the walk is drawn
    // whole until the pass recomputes the end. A write can then never fail on a stale terminal.
    const fits=(!terminal.cut||terminal.cut.segment<walk.length)&&(!terminal.start||terminal.start.segment<walk.length)
      &&(!terminal.adoptedJoins||terminal.adoptedJoins.every(join=>join.nextSegment<walk.length));
    if(fits)fields.approachTerminal=terminal;else delete fields.approachTerminal;
    fields.segmentIds=fits?[...walk,...terminal.extensionId?[terminal.extensionId]:[]]:walk;
  }else if(!fields.approachClassification)delete fields.approachTerminal;
  // Approach derivations (2026-11-19): the terrain metrics are the owner's alone.
  if(!residentWalk&&fields.kind==='APPROACH'&&state.derivations?.approachMetrics)fields.approachMetrics=state.derivations.approachMetrics;else delete fields.approachMetrics;
  // The owner's derived preference stands in for a producer ranking (never a statement), a missing value, its own earlier
  // derivation, or a correction that chooses nothing ({preferred:false, tier:null}, which Rockdev's editor saves with an
  // approach). A person's real choice, a source-stated one and a legacy value people set stay as they are.
  const corrected=state.corrections.approachPreference,chosen=Boolean(corrected&&(corrected.preferred||corrected.tier!==null));
  if(!residentWalk&&fields.kind==='APPROACH'&&state.derivations?.approachPreference&&!chosen){
    const ranking=stated?.approachPreference!==undefined&&stated.approachClassification?.preference.policy!=='SOURCE_STATED';
    const replaceable=!fields.approachPreference||corrected!==undefined||Boolean(fields.approachPreference.basis&&fields.approachPreference.basis!=='SOURCE_STATED');
    if(ranking||replaceable)fields.approachPreference=state.derivations.approachPreference;
  }
  if(fields.kind==='PARKING'&&state.derivations?.parkingRoad)fields.parkingRoad=state.derivations.parkingRoad;else delete fields.parkingRoad;
  currentSourceAssessments(fields,stated,state.record.id);
  // Only the owner marks a record obsolete; sources and people cannot state it. An archived record is retired instead.
  const obsolete=fields.stage==='ARCHIVED'?undefined:obsoleteStatus(state);
  if(obsolete)fields.obsolete=obsolete;else delete fields.obsolete;
  // Only the owner marks unverified shown values, from the final record (verified below).
  delete fields.verification;
  // Pending review is the owner's hold, not a source or a person's field. Absent means accepted.
  if(state.reviewHold)fields.review='PENDING';else delete fields.review;
  if(isClimb(fields.kind)){
    // Ordinary factual corrections cannot become subjective ratings. The
    // dedicated starting grade exists only for a human-created climb.
    const baseline=state.createdByHuman?(state.startingGrade??null):(stated?.grade??null);
    const normalized=resolveClimbingGrade({...fields,grade:baseline});
    const sourceQuality=stated?.characteristics.find(value=>value.key==='QUALITY')?.value??null;
    // Keep the original in the contribution, grade conversion and application.
    // Votes retain their own authority but never decide a condition for the reader.
    const conditional=fields.information?.gradeApplications?.[0]?.unconditional===null;
    const ratings=resolveRatings({kind:fields.kind,createdByHuman:state.createdByHuman,baseline:conditional?null:normalized.grade,
      sourceQuality,authority:state.ratingAuthority});
    return verified(state,active,{...normalized,grade:conditional?null:ratings.grade.value,ratings,
      characteristics:[...normalized.characteristics.filter(value=>value.key!=='QUALITY'),
        ...(ratings.quality.value!==null?[{key:'QUALITY',valueSchemaVersion:1,value:{stars:ratings.quality.value,outOf:3}}]:
          ratings.quality.status==='UNSCALED'&&sourceQuality?[{key:'QUALITY',valueSchemaVersion:1,value:sourceQuality}]:[])],
      id:state.record.id,revision:state.record.revision+1});
  }
  delete fields.ratings;
  return verified(state,active,{...resolveClimbingGrade(fields),id:state.record.id,revision:state.record.revision+1});
}
/** People's gym corrections win for the properties they changed (user decision 2026-11-19: Rockdev corrections still
 * win over everything); every other property follows the sources. A person's verification and a checked reading are
 * both verifications, so the newest one counts. A combination the model refuses keeps the person's whole details. */
function correctedFacility(sources:FacilityDetails,person:FacilityDetails,corrected:readonly FacilityProperty[]):FacilityDetails{
  const merged:Record<string,unknown>={...sources};
  for(const property of corrected)merged[property]=person[property];
  if(corrected.includes('verifiedAt')){
    const times=[person.verifiedAt,sources.verifiedAt].filter((value):value is string=>value!==null);
    merged.verifiedAt=times.sort((a,b)=>Date.parse(a)-Date.parse(b)).at(-1)??null;
  }
  const parsed=FacilityDetailsSchema.safeParse(merged);
  return parsed.success?parsed.data:person;
}
/** The facility properties an edit changed, added to those already corrected. A facility correction without a recorded
 * list (a person-created venue, or one from before property tracking) stays a whole correction. */
function facilityCorrectionsAfter(state:RecordState,patch:RecordPatch,reset:readonly (keyof RecordFields)[]):FacilityProperty[]|undefined{
  if(reset.includes('facility'))return undefined;
  const prior=Object.hasOwn(state.corrections,'facility')?state.facilityCorrections??[...FACILITY_PROPERTIES]:[];
  if(!patch.facility||state.record.kind!=='CLIMBING_FACILITY'||state.createdByHuman)return Object.hasOwn(state.corrections,'facility')?state.facilityCorrections:undefined;
  const before=state.record.facility,after=patch.facility;
  const changed=FACILITY_PROPERTIES.filter(p=>canonicalValue(after[p])!==canonicalValue(before?.[p]));
  return FACILITY_PROPERTIES.filter(p=>prior.includes(p)||changed.includes(p));
}
export function resolveClimbingGrade<T extends RecordFields>(fields:T):T{
  if(isRopedClimb(fields.kind)){
    const raw=fields.grade;
    if(!raw){const next={...fields};delete next.gradeConversion;return next;}
    // A project route (user 2026-11-10 "introduce a Proj grade"; routes and pitches 2026-11-20): the guide's marker is the
    // grade, as for problems. The conversion keeps the printed source ("Proj. (8?)"), so nothing the guide said is lost.
    if(statesProject(raw.value))return {...fields,grade:{system:'UNSPECIFIED',value:PROJECT_GRADE_VALUE},
      gradeConversion:{source:StatedGradeSchema.parse(raw),status:'UNRESOLVED',french:null,tableVersion:null,qualifiers:[]}};
    const gradeConversion=convertRouteGrade(raw);
    return {...fields,grade:gradeConversion.french?{system:'French',value:gradeConversion.french.value}:null,gradeConversion};
  }
  const next={...fields,grade:fields.kind==='PROBLEM'?normalizeGrade(fields.grade):fields.grade};delete next.gradeConversion;return next;
}
export function newHumanRecord(record:ClimbingRecord):RecordState{
  if(record.media.some(m=>m.documentaryPhoto))
    throw new CoreConflict('DELIVERY_CONFLICT','Only a source contribution can add a documentary photograph');
  if(record.ratings||record.sourceResolution||record.media.some(m=>m.publication)||record.characteristics.some(value=>value.key==='QUALITY'))
    throw new CoreConflict('DELIVERY_CONFLICT','Quality and consensus are resolved by the owner from sources and eligible votes');
  if(record.container?.guideMaps.status==='PENDING'||record.climb?.processing?.some(work=>work.source||work.sourceAssessment))
    throw new CoreConflict('DELIVERY_CONFLICT','Only a source contribution can assert pending source work');
  const parsed=ClimbingRecordSchema.parse(record),{id:_id,revision:_revision,visibility:_visibility,review:_review,...fields}=parsed;
  assertClimbingCharacteristics(parsed.kind,parsed.characteristics);
  const grouping=!parsed.grouping&&parsed.parentId&&['BOULDER'].includes(parsed.kind)?
    {membership:'EXPLICIT' as const,nameComponents:[]}:parsed.grouping;
  const state:RecordState={record:{...resolveClimbingGrade(parsed),...(grouping?{grouping}:{}),revision:0},createdByHuman:true,
    startingGrade:parsed.grade,contributions:[],corrections:{...fields,...(grouping?{grouping}:{})}};
  return {...state,record:resolveRecordState(state)};
}
export function problemLifecycle(state:RecordState,raw:z.infer<typeof ProblemLifecycleCommandSchema>):RecordState{
  const command=ProblemLifecycleCommandSchema.parse(raw);
  if(!isClimb(state.record.kind))throw new CoreConflict('DELIVERY_CONFLICT','A climb lifecycle command requires a climb');
  if(state.record.revision!==command.expectedRevision)throw new CoreConflict('REVISION_CONFLICT','The problem changed since this action was saved');
  if((command.action==='ARCHIVE')===(state.record.stage==='ARCHIVED'))return state;
  const next={...state,...(command.action==='ARCHIVE'&&state.record.stage!=='ARCHIVED'?{beforeArchiveStage:state.record.stage}:{}),
    corrections:{...state.corrections,stage:command.action==='ARCHIVE'?'ARCHIVED' as const:state.beforeArchiveStage??'DEVELOPMENT_STARTED' as const}};
  return {...next,record:resolveRecordState(next)};
}
export function orderPhotos(state:RecordState,raw:z.infer<typeof PhotoOrderCommandSchema>):RecordState{
  const command=PhotoOrderCommandSchema.parse(raw),record=state.record;
  if(!['BOULDER','CLIFF','ROUTE','SECTOR','AREA','REGION'].includes(record.kind))throw new CoreConflict('DELIVERY_CONFLICT','Photo order requires a climbing place');
  if(record.revision!==command.expectedRevision)throw new CoreConflict('REVISION_CONFLICT','The photos changed since this order was saved');
  const photos=record.media.filter(media=>media.provider===command.provider&&media.kind==='PHOTO'&&media.status==='READY').map(media=>media.id);
  if(canonicalValue([...photos].sort())!==canonicalValue([...command.photoIds].sort()))
    throw new CoreConflict('REVISION_CONFLICT','The current photos differ from the saved order');
  const presentation=record.presentation??{mediaOrder:[],numberingRevision:0,numberingPending:false,stableCode:null,photoId:null,documentId:null};
  const next={...state,corrections:{...state.corrections,presentation:{...presentation,
    mediaOrder:[...command.photoIds,...presentation.mediaOrder.filter(id=>!photos.includes(id))]}}};
  return {...next,record:resolveRecordState(next)};
}
/** A delivery withdrew a statement about a record the owner never had: a permanent refusal, not an outage. */
export class WithdrawalWithoutRecord extends Error{
  constructor(readonly recordId:string,readonly contributionKey:string){super('A withdrawn contribution cannot create a record');}
}
/** Set or clear the completion hold (PENDING_COMPLETION) and resolve the record again. A later accepted revision of
 * the climb clears it, so the record returns with the same identity and every correction on top. */
/** Whether the record awaits an update from its producer (see obsolete.ts). A person's record is theirs and never
 * obsolete; any current contribution (another source, a venue, an unannounced delivery) makes the record current. */
function obsoleteStatus(state:RecordState):Obsolete|undefined{
  if(state.createdByHuman)return undefined;
  const active=state.contributions.filter(c=>!c.withdrawn&&!servesParkingOnly(c));
  if(!active.length)return undefined;
  const marks=new Map((state.producerMarks??[]).map(mark=>[mark.key,mark]));
  if(active.some(c=>!marks.has(c.key)&&!isLegacyContribution(c.key)))return undefined;
  const marked=active.flatMap(c=>{const mark=marks.get(c.key);return mark?[mark]:[];});
  if(marked.length){
    const newest=[...marked].sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt)||a.key.localeCompare(b.key))[0]!;
    return {reason:'PRODUCER_UPDATE',since:marked.map(mark=>mark.since).sort()[0]!,sourceIds:[...new Set(marked.map(mark=>mark.sourceId))].sort(),
      producerGeneration:newest.producerGeneration,detail:newest.detail};
  }
  // Legacy-only: the owner's pass decides, because "no current delivery uses it" depends on other climbs.
  const legacy=state.derivations?.obsolete;
  return legacy?.reason==='LEGACY_PIPELINE'?legacy:undefined;
}
const utc=(instant:string)=>new Date(instant).toISOString();
function joinMarks(a:ProducerMark,b:ProducerMark):ProducerMark{
  const newer=b.issuedAt>a.issuedAt||b.issuedAt===a.issuedAt&&b.producerGeneration>a.producerGeneration?b:a;
  return {...newer,climbIds:[...new Set([...a.climbIds,...b.climbIds])].sort(),since:a.since<b.since?a.since:b.since};
}
const withMarks=(state:RecordState,marks:readonly ProducerMark[]):RecordState=>{
  const {producerMarks:_previous,...rest}=state;
  const next:RecordState={...rest,...(marks.length?{producerMarks:[...marks].sort((a,b)=>a.key.localeCompare(b.key))}:{})};
  return {...next,record:resolveRecordState(next)};
};
/** Marks one current contribution as announced obsolete by its producer. A withdrawn or missing contribution has
 * nothing current to mark, so the state is returned unchanged. */
export function markProducerUpdate(state:RecordState,input:{key:string;sourceId:string;climbId:string;producerGeneration:string;
  detail:string;issuedAt:string}):RecordState{
  if(!state.contributions.some(c=>c.key===input.key&&!c.withdrawn))return state;
  const issuedAt=utc(input.issuedAt),mark=ProducerMarkSchema.parse({key:input.key,sourceId:input.sourceId,producerGeneration:input.producerGeneration,
    climbIds:[input.climbId],detail:input.detail,since:issuedAt,issuedAt});
  const previous=state.producerMarks?.find(m=>m.key===input.key);
  const joined=previous?joinMarks(previous,mark):mark;
  if(previous&&canonicalValue(previous)===canonicalValue(joined))return state;
  return withMarks(state,[...(state.producerMarks??[]).filter(m=>m.key!==input.key),joined]);
}
/** A delivery that carries this contribution again clears its mark, even when nothing in it changed. */
export function clearProducerMark(state:RecordState,key:string):RecordState{
  if(!state.producerMarks?.some(m=>m.key===key))return state;
  return withMarks(state,state.producerMarks.filter(m=>m.key!==key));
}
/** A climb's next delivery (UPSERT or WITHDRAW) answers its own announcement: the climb leaves every mark it made, and
 * a mark no climb holds any more is gone. */
export function releaseProducerMarks(state:RecordState,climbId:string):RecordState{
  if(!state.producerMarks?.some(m=>m.climbIds.includes(climbId)))return state;
  return withMarks(state,state.producerMarks.flatMap(m=>{
    const climbIds=m.climbIds.filter(id=>id!==climbId);return climbIds.length?[{...m,climbIds}]:[];}));
}
export function withCompletionHold(state:RecordState,hold:{requestId:string}|undefined):RecordState{
  if(!hold&&!state.pendingCompletion)return state;
  const {pendingCompletion:_previous,...rest}=state;
  const next:RecordState={...rest,...(hold?{pendingCompletion:{requestId:hold.requestId}}:{})};
  return {...next,record:resolveRecordState(next)};
}
/** Hold a delivery for a person. A record that is already pending keeps its hold, so an identical redelivery
 * does not bump a revision. The hold is not an archive: the editor still shows the place. */
export function withReviewHold(state:RecordState,hold:{requestId:string}|undefined):RecordState{
  if(!hold&&!state.reviewHold)return state;
  if(hold&&state.reviewHold&&state.record.review==='PENDING')return state;
  const {reviewHold:_previous,...rest}=state;
  const next:RecordState={...rest,...(hold?{reviewHold:{requestId:hold.requestId}}:{})};
  return {...next,record:resolveRecordState(next)};
}
/** Keep the last accepted snapshot and remember the new delivery until someone submits it.
 * Returns the same state when the delivery restates the accepted contribution or the overlay already held. */
export function stashPendingUpdate(state:RecordState,claim:Contribution,requestId:string):RecordState{
  const contribution=ContributionSchema.parse(claim);
  const current=state.contributions.find(c=>c.key===contribution.key&&!c.withdrawn);
  if(current&&canonicalValue(current)===canonicalValue(contribution)){
    if(!state.pendingUpdate)return state;
    const {pendingUpdate:_drop,pendingCorrections:_edits,...rest}=state;
    return rest;
  }
  if(state.pendingUpdate&&canonicalValue(state.pendingUpdate.contribution)===canonicalValue(contribution))return state;
  return {...state,pendingUpdate:{requestId,contribution}};
}
/** The editor's view of an accepted record that has a newer delivery. The stored record is unchanged. */
export function previewPendingUpdate(state:RecordState):ClimbingRecord{
  if(!state.pendingUpdate)return state.record;
  const {pendingUpdate,reviewHold:_hold,pendingCorrections,...base}=state;
  const corrections=pendingCorrections?{...base.corrections,...pendingCorrections}:base.corrections;
  const applied=contribute({...base,corrections},pendingUpdate.contribution);
  return {...applied.record,revision:state.record.revision,review:'PENDING'};
}
export function pendingReview(state:RecordState|undefined):boolean{
  return Boolean(state&&(state.reviewHold||state.pendingUpdate||state.record.review==='PENDING'));
}
/** Submit accepts this record, every still-pending ancestor, and — for a sector — its pending parkings and approaches.
 * A parking or an approach submits alone only once each sector it serves is already accepted. */
export function recordsAcceptedWith(root:string,states:ReadonlyMap<string,RecordState>):string[]{
  const rootState=states.get(root);
  if(!rootState||!pendingReview(rootState))throw new CoreConflict('DELIVERY_CONFLICT','This record is not pending review');
  const ids=[root];
  const seen=new Set<string>([root]);
  let parentId=rootState.record.parentId;
  while(parentId&&!seen.has(parentId)){
    seen.add(parentId);
    const parent=states.get(parentId);
    if(!parent)break;
    if(pendingReview(parent))ids.push(parentId);
    parentId=parent.record.parentId;
  }
  if(rootState.record.kind==='SECTOR'){
    for(const [id,state] of states){
      if(seen.has(id)||!pendingReview(state))continue;
      const record=state.record;
      if(record.kind==='PARKING'&&record.sectorIds.includes(root)||record.kind==='APPROACH'&&record.sectorId===root)ids.push(id);
    }
  }
  if(rootState.record.kind==='PARKING'||rootState.record.kind==='APPROACH'){
    const sectorIds=rootState.record.kind==='APPROACH'?rootState.record.sectorId?[rootState.record.sectorId]:[]:rootState.record.sectorIds;
    for(const sectorId of sectorIds)if(pendingReview(states.get(sectorId)))
      throw new CoreConflict('DELIVERY_CONFLICT','Submit the sector before its parking or approach');
  }
  return ids;
}
/** Accept the pending delivery. One resolve, so the stored revision advances once. */
export function acceptReview(state:RecordState,expectedRevision:number):RecordState{
  if(state.record.revision!==expectedRevision)throw new CoreConflict('REVISION_CONFLICT','The record changed; compare the review with its current revision');
  if(!state.reviewHold&&!state.pendingUpdate)throw new CoreConflict('DELIVERY_CONFLICT','This record is not pending review');
  const {reviewHold:_hold,pendingUpdate,pendingCorrections,...base}=state;
  const corrections=pendingCorrections?{...base.corrections,...pendingCorrections}:base.corrections;
  const held:RecordState={...base,corrections};
  return pendingUpdate?contribute(held,pendingUpdate.contribution):{...held,record:resolveRecordState(held)};
}
const REVIEW_RECEIPT_SKIP=new Set(['visibility','ratings','sourceResolution','obsolete','verification','review','approachTerminal','approachMetrics','parkingRoad','computedApproach','gradeConversion','presentation']);
export type ReviewReceipt={requestId:string;contributionKey:string;fields:{field:string;delivered:unknown;accepted:unknown;changed:boolean}[]};
/** Delivered canonical value against the accepted value, per source-owned field. No source text, prompt or model output. */
export function reviewReceipt(before:RecordState,after:RecordState):ReviewReceipt|undefined{
  const requestId=before.pendingUpdate?.requestId??before.reviewHold?.requestId;
  const contribution=before.pendingUpdate?.contribution??[...before.contributions].reverse().find(c=>!c.withdrawn);
  if(!requestId||!contribution)return undefined;
  const asserted=contribution.assertedFields?new Set<string>(contribution.assertedFields):undefined;
  const fields=(Object.keys(contribution.fields) as (keyof RecordFields)[]).filter(field=>!REVIEW_RECEIPT_SKIP.has(field)&&(!asserted||asserted.has(field))).sort()
    .map(field=>{const delivered=contribution.fields[field],accepted=after.record[field];
      return {field,delivered,accepted,changed:canonicalValue(delivered)!==canonicalValue(accepted)};});
  return {requestId,contributionKey:contribution.key,fields};
}
/** The delivery branch: a public record keeps its snapshot and stashes the new claim; anything else is stored pending
 * when the delivery still needs a person. Missing means accepted. completion is only for the climb itself. */
const OwnerValues=new Set(['id','revision','review','verification','sourceResolution','ratings','obsolete','sources']);
/** A human-gated public update of an existing head may fill unknown values or advance already marked values.
 * Resolve first so ordinary corrections and independent source precedence remain authoritative. Do not silently
 * publish a different unmarked value from the rest of the pending envelope. */
export function markedReviewUpdateIssue(before:RecordState|undefined,after:RecordState,claim:Contribution):string|undefined{
  if(!before||before.record.stage==='ARCHIVED')return undefined;
  if(before.reviewHold||before.pendingUpdate||before.pendingCompletion||before.record.review==='PENDING')return 'marked_public_other_review_pending';
  const original=before.record,next=after.record,marks=next.verification?.unverified??[];
  const eligible=(path:{field:string;key?:string})=>{
    if(!claim.unverified?.some(mark=>pathKey(mark)===pathKey(path))||!marks.some(mark=>pathKey(mark)===pathKey(path)))return false;
    return !statesPath(original,undefined,path)||original.verification?.unverified.some(mark=>pathKey(mark)===pathKey(path));
  };
  const keys=new Set([...Object.keys(original),...Object.keys(next)] as (keyof ClimbingRecord)[]);
  for(const field of keys){
    if(OwnerValues.has(field)||canonicalValue(original[field])===canonicalValue(next[field]))continue;
    if(field==='parentId'&&eligible({field:'climb',key:'rockId'}))continue;
    if(field==='characteristics'){
      const properties=new Set([...original.characteristics,...next.characteristics].map(v=>v.key));
      if([...properties].every(key=>{const path={field,key};
        return canonicalValue(pathValue(original,path))===canonicalValue(pathValue(next,path))||eligible(path);}))continue;
    }
    if(['climb','roped','cliff','information'].includes(field)&&original[field]&&next[field]){
      const old=original[field] as Record<string,unknown>,fresh=next[field] as Record<string,unknown>;
      if([...new Set([...Object.keys(old),...Object.keys(fresh)])].every(key=>
        canonicalValue(old[key])===canonicalValue(fresh[key])||eligible({field,key})))continue;
    }
    if(!eligible({field}))return 'marked_public_verified_or_unmarked_change';
  }
  return undefined;
}
export function applyDeliveredClaim(before:RecordState|undefined,id:string,claim:Contribution,review:{requestId:string}|undefined,completion:{requestId:string}|undefined,isClimbRecord:boolean):RecordState{
  const alreadyPublic=Boolean(before&&!before.reviewHold&&before.record.review!=='PENDING'&&!before.pendingCompletion&&before.record.stage!=='ARCHIVED');
  if(review&&alreadyPublic)return stashPendingUpdate(before!,claim,review.requestId);
  // A delivery that is not itself pending replaces the overlay. Edits made on that overlay stay, and win over the new source.
  let base=before;
  if(before&&(before.pendingUpdate||before.pendingCorrections)){
    const {pendingUpdate:_drop,pendingCorrections,...rest}=before;
    base={...rest,...(pendingCorrections?{corrections:{...rest.corrections,...pendingCorrections}}:{})};
  }
  let next=base?contribute(base,claim):newSourceRecord(id,claim);
  if(review)next=withReviewHold(next,{requestId:review.requestId});
  if(isClimbRecord)next=withCompletionHold(next,completion);
  return next;
}
export function newSourceRecord(id:string,contribution:Contribution):RecordState{
  const c=ContributionSchema.parse(contribution);
  assertClimbingCharacteristics(c.fields.kind,c.fields.characteristics);
  if(c.withdrawn)throw new WithdrawalWithoutRecord(id,c.key);
  const record=ClimbingRecordSchema.parse({id,revision:0,...c.fields});
  const state={record,createdByHuman:false,contributions:[c],corrections:{}};
  return {...state,record:resolveRecordState(state)};
}
export function contribute(state:RecordState,input:Contribution):RecordState{
  const contribution=ContributionSchema.parse(input),previous=state.contributions.find(c=>c.key===contribution.key);
  if(!contribution.withdrawn)assertClimbingCharacteristics(contribution.fields.kind,contribution.fields.characteristics);
  if(previous){
    if(previous.revision===contribution.revision){
      if(canonicalValue(previous)!==canonicalValue(contribution))throw new CoreConflict('DELIVERY_CONFLICT','A source revision cannot change its contents');
      return state;
    }
    if(contribution.revision<previous.revision)throw new CoreConflict('SOURCE_REVISION_CONFLICT','The source contribution is older than its current revision');
  }
  const contributions=[...state.contributions.filter(c=>c.key!==contribution.key),contribution];
  const editionChanged=previous?.publicationDate&&contribution.publicationDate&&previous.publicationDate!==contribution.publicationDate;
  const priorEditions=retainedEditions(contributions,[...state.priorEditions??[],...(editionChanged&&previous?[previous]:[])]);
  const next={...state,contributions,...(priorEditions.length||state.priorEditions?{priorEditions}:{})};
  return {...next,record:resolveRecordState(next)};
}
export function editRecord(state:RecordState,input:Edit,verifiedMedia:readonly ClimbingRecord['media'][number][]=[]):RecordState{
  const edit=EditSchema.parse(input);
  // An accepted record's pending delivery is edited on the overlay. The published snapshot stays until submit.
  const shown=state.pendingUpdate?previewPendingUpdate(state):state.record;
  if(Object.hasOwn(edit.patch,'climb')){
    const retained=shown.climb?.processing?.filter(work=>work.source||work.sourceAssessment)??[];
    const submitted=edit.patch.climb?.processing?.filter(work=>work.source||work.sourceAssessment)??[];
    if(canonicalValue(retained)!==canonicalValue(submitted))
      throw new CoreConflict('DELIVERY_CONFLICT','Pending work stays bound to the source contribution');
    if(submitted.some(work=>work.sourceAssessment)&&edit.patch.climb){
      if(submitted.some(work=>work.sourceAssessment&&work.sourceAssessment.sectorId!==edit.patch.climb!.sectorId))
        throw new CoreConflict('DELIVERY_CONFLICT','A pending source assessment must be reassessed before changing its sector');
      if(canonicalValue(edit.patch.climb)===canonicalValue(shown.climb))delete edit.patch.climb;
      else edit.patch.climb={...edit.patch.climb,processing:(edit.patch.climb.processing??[]).filter(work=>!work.sourceAssessment)};
    }
  }
  if(Object.hasOwn(edit.patch,'container')){
    const prior=shown.container?.guideMaps,next=edit.patch.container?.guideMaps;
    if((prior?.status==='PENDING'||next?.status==='PENDING')&&canonicalValue(prior)!==canonicalValue(next))
      throw new CoreConflict('DELIVERY_CONFLICT','Pending map assessment stays bound to the source contribution');
    if(prior?.status==='PENDING'){
      if(canonicalValue(shown.container)!==canonicalValue(edit.patch.container))
        throw new CoreConflict('DELIVERY_CONFLICT','Pending source map preparation is read-only');
      delete edit.patch.container;
    }
  }
  const protectedMedia=(media:ClimbingRecord['media'][number])=>{const {visibility:_,...content}=media;return canonicalValue(content);};
  for(const media of edit.patch.media??[])if((media.publication||media.source?.role==='WEB')&&
    ![...shown.media,...verifiedMedia].some(previous=>protectedMedia(previous)===protectedMedia(media)))
    throw new CoreConflict('DELIVERY_CONFLICT',media.source?.role==='WEB'?'An indexed map requires an authorized archive receipt':'Published topos require a verified media-provider proof');
  // A guide drawing is the guide's original (user 2026-11-20, "read-only, never editable"): people may hide one, never
  // add, change or remove it. Only its producer's delivery does.
  const drawings=(media:readonly ClimbingRecord['media'][number][])=>canonicalValue(media.filter(m=>m.kind==='GUIDE_DRAWING').map(protectedMedia).sort());
  if(edit.patch.media&&drawings(edit.patch.media)!==drawings(shown.media))
    throw new CoreConflict('DELIVERY_CONFLICT','A guide drawing is the guide\'s original: it cannot be added, changed or removed');
  const documentary=(media:readonly ClimbingRecord['media'][number][])=>canonicalValue(media.filter(m=>m.documentaryPhoto).map(protectedMedia).sort());
  if(edit.patch.media&&documentary(edit.patch.media)!==documentary(shown.media))
    throw new CoreConflict('DELIVERY_CONFLICT','Only a source contribution can add, change or remove a documentary photograph');
  if((Object.hasOwn(edit.patch,'grade')||edit.reset.includes('grade'))&&
    (!state.createdByHuman||state.ratingAuthority?.gradeEverEstablished))
    throw new CoreConflict('DELIVERY_CONFLICT','Only a RockDev-created starting grade can be edited before consensus');
  const quality=(values:ClimbingRecord['characteristics'])=>values.find(value=>value.key==='QUALITY')??null;
  if(edit.reset.includes('characteristics')&&quality(shown.characteristics)||
    edit.patch.characteristics&&canonicalValue(quality(edit.patch.characteristics))!==canonicalValue(quality(shown.characteristics)))
    throw new CoreConflict('DELIVERY_CONFLICT','Quality is determined by sources and community votes, not editor corrections');
  if(edit.expectedRevision!==state.record.revision)throw new CoreConflict('REVISION_CONFLICT','The record changed; compare the saved edit with its current revision');
  if(edit.reset.length&&!state.contributions.some(c=>!c.withdrawn)&&!state.pendingUpdate)throw new CoreConflict('SOURCE_REVISION_CONFLICT','There is no current source value to restore');
  if(state.pendingUpdate){
    const pendingCorrections:OptionalRecordFields={...state.pendingCorrections,...edit.patch};
    if(Object.hasOwn(edit.patch,'line')&&!Object.hasOwn(edit.patch,'pathSections'))delete pendingCorrections.pathSections;
    for(const key of edit.reset)delete pendingCorrections[key];
    const {pendingCorrections:_previous,...rest}=state;
    const next:RecordState={...rest,...(Object.keys(pendingCorrections).length?{pendingCorrections}:{})};
    return {...next,record:{...state.record,revision:state.record.revision+1}};
  }
  const corrections:RecordPatch={...state.corrections,...edit.patch};
  // A raw geometry edit replaces its old section geometry too; explicit paired sections remain authoritative.
  if(Object.hasOwn(edit.patch,'line')&&!Object.hasOwn(edit.patch,'pathSections'))delete corrections.pathSections;
  if(['REGION','AREA','SECTOR','BOULDER'].includes(state.record.kind)&&
    (Object.hasOwn(edit.patch,'parentId')||Object.hasOwn(edit.patch,'spatial')&&['REGION','AREA','SECTOR'].includes(state.record.kind)))
    corrections.grouping={...state.record.grouping,nameComponents:state.record.grouping?.nameComponents??[],membership:'EXPLICIT'};
  for(const key of edit.reset)delete corrections[key];
  let suppressedMediaIds=state.suppressedMediaIds;
  if(edit.reset.includes('media'))suppressedMediaIds=[];
  if(edit.patch.media&&state.providerMedia?.length){
    const retained=new Set(edit.patch.media.map(media=>media.id)),managed=new Set(state.providerMedia.flatMap(snapshot=>snapshot.assetIds));
    suppressedMediaIds=[...new Set([...(suppressedMediaIds??[]).filter(id=>!retained.has(id)),
      ...state.record.media.filter(media=>managed.has(media.id)&&!retained.has(media.id)).map(media=>media.id)])];
  }
  const {facilityCorrections:_facility,...unchanged}=state,facilityCorrections=facilityCorrectionsAfter(state,edit.patch,edit.reset);
  const next={...unchanged,corrections,...(Object.hasOwn(edit.patch,'grade')?{startingGrade:edit.patch.grade??null}:{}),
    ...(suppressedMediaIds?{suppressedMediaIds}:{}),...(facilityCorrections?{facilityCorrections}:{})},record=resolveRecordState(next);
  if(['kind','characteristics'].some(key=>Object.hasOwn(edit.patch,key)||edit.reset.includes(key as 'kind'|'characteristics')))
    assertClimbingCharacteristics(record.kind,record.characteristics);
  return {...next,record};
}
/** Rockdev CONFIRM: a person states that unverified shown values are right. Each confirmation binds to the value shown
 * now, so it lapses if a source later delivers another; it never freezes the value, unlike a correction. Online only:
 * it needs the current revision. Grades and quality, which people cannot correct, are confirmed this way too. */
export function confirmRecord(state:RecordState,input:{expectedRevision:number;paths:readonly {field:string;key?:string|undefined}[]},
  actorId:string,at:string):RecordState{
  if(input.expectedRevision!==state.record.revision)throw new CoreConflict('REVISION_CONFLICT','The record changed; compare the confirmed values with its current revision');
  const keys=input.paths.map(pathKey);
  if(new Set(keys).size!==keys.length)throw new CoreConflict('DELIVERY_CONFLICT','Confirm each value once');
  const confirmed=input.paths.map(path=>{
    if(unverifiedPathIssue(path)||!fieldVerification(state.record,path.field as MarkableField,path.key))
      throw new CoreConflict('DELIVERY_CONFLICT','Only a shown unverified value can be confirmed: '+pathKey(path));
    const valueSha256=confirmationValueSha256(state.record,path)!;
    return ConfirmationSchema.parse({field:path.field,...(path.key!==undefined?{key:path.key}:{}),valueSha256,actorId,at});
  });
  // A newer confirmation of a path replaces the older one; confirmations of values no longer shown have lapsed.
  const kept=(state.confirmations??[]).filter(c=>!keys.includes(pathKey(c))&&confirmationValueSha256(state.record,c)===c.valueSha256);
  const next={...state,confirmations:[...kept,...confirmed].slice(-100)};
  return {...next,record:resolveRecordState(next)};
}
export function observeRecord(state:RecordState,input:Observe,actorId:string,recordedAt:number,evidenceId:string):RecordState{
  const request=ObserveSchema.parse(input),value=request.observation;
  if(!['BOULDER','CLIFF','AREA','SECTOR'].includes(state.record.kind))
    throw new CoreConflict('DELIVERY_CONFLICT','Presence observations belong to physical objects or bouldering areas');
  if(Date.parse(value.observedAt)>recordedAt+30_000)throw new CoreConflict('DELIVERY_CONFLICT','The observation time is in the future');
  const id=RecordIdSchema.parse(evidenceId);
  const evidence={id,origin:value.origin,independent:true,scannerDerived:false,uncertain:false,withdrawn:false,
    presence:value.presence,position:value.position,horizontalUncertaintyMetres:value.horizontalUncertaintyMetres,containingArea:value.containingArea,
    ...(value.boulderingPresence?{boulderingPresence:value.boulderingPresence}:{}),
    citationId:'actor:'+actorId+':observed:'+value.observedAt,revision:recordedAt};
  const patch:RecordPatch={establishment:[...(state.corrections.establishment??[]),evidence],...(value.stage?{stage:value.stage}:{})};
  if(value.position)patch.spatial={...state.record.spatial,point:value.position,horizontalUncertaintyMetres:value.horizontalUncertaintyMetres,
    precision:value.horizontalUncertaintyMetres===null?'UNKNOWN':value.horizontalUncertaintyMetres<=10?'PRECISE':'APPROXIMATE',evidenceIds:[id]};
  return editRecord(state,{mutationId:request.mutationId,expectedRevision:request.expectedRevision,patch,reset:[]});
}
export function sourceConflicts(state:RecordState){
  const active=activeSourceEditions(state).filter(c=>!servesParkingOnly(c)),fields=Object.keys(RecordFieldsSchema.shape) as (keyof RecordFields)[];
  return fields.flatMap(field=>{
    const claims=active.map(c=>({contribution:c.key,publicationDate:c.publicationDate??null,value:c.fields[field]}));
    return new Set(claims.map(c=>canonicalValue(c.value))).size>1?[{field,claims,corrected:Object.hasOwn(state.corrections,field)}]:[];
  });
}

/** A merge never silently chooses between independently authored values. Source
 * claims remain separate and both identities continue to resolve afterwards. */
export function mergeRecordStates(target:RecordState,source:RecordState,input:Merge):RecordState{
  const request=MergeSchema.parse(input);
  if(target.routeHistory||source.routeHistory)throw new CoreConflict('DELIVERY_CONFLICT','Historical routes retain separate identities');
  if(target.record.id!==request.targetId||source.record.id!==request.sourceId||
    target.record.revision!==request.expectedTargetRevision||source.record.revision!==request.expectedSourceRevision)
    throw new CoreConflict('REVISION_CONFLICT','A merge input changed');
  if(target.record.kind!==source.record.kind)throw new CoreConflict('DELIVERY_CONFLICT','A merge must preserve record kind');
  const corrections:Record<string,unknown>={...target.corrections};
  for(const [field,value] of Object.entries(source.corrections)){
    const key=field as keyof RecordFields;
    // Owner-written fields are never a person's correction to carry over (obsolete is the owner's mark).
    if(key==='visibility'||key==='ratings'||key==='sourceResolution'||key==='obsolete'||key==='verification'||key==='review')continue;
    if(Object.hasOwn(corrections,key)&&canonicalValue(corrections[key])!==canonicalValue(value)&&!request.choices[key])
      throw new CoreConflict('DELIVERY_CONFLICT','A merge must resolve conflicting human field: '+key);
    if(!Object.hasOwn(corrections,key)||request.choices[key]==='SOURCE')corrections[key]=value;
  }
  const contributions=new Map(target.contributions.map(c=>[c.key,c]));
  for(const c of source.contributions){const previous=contributions.get(c.key);
    if(previous?.revision===c.revision&&canonicalValue(previous)!==canonicalValue(c))
      throw new CoreConflict('DELIVERY_CONFLICT','A source revision has conflicting contents');
    if(!previous||previous.revision<c.revision)contributions.set(c.key,c);
  }
  const next:RecordState={record:target.record,createdByHuman:target.createdByHuman||source.createdByHuman,
    startingGrade:target.startingGrade??source.startingGrade??null,
    ...((target.ratingAuthority||source.ratingAuthority)?{ratingAuthority:{
      gradeEverEstablished:Boolean(target.ratingAuthority?.gradeEverEstablished||source.ratingAuthority?.gradeEverEstablished),
      qualityEverEstablished:Boolean(target.ratingAuthority?.qualityEverEstablished||source.ratingAuthority?.qualityEverEstablished),
      grade:null,quality:null}}:{}),
    ...((request.choices.stage==='SOURCE'?source:target).beforeArchiveStage?
      {beforeArchiveStage:(request.choices.stage==='SOURCE'?source:target).beforeArchiveStage!}:{}),
    ...(target.generatedByOwner||source.generatedByOwner?{generatedByOwner:true}:{}),
    ...(target.derivations?{derivations:target.derivations}:{}),
    ...((target.providerMedia?.length||source.providerMedia?.length)?{providerMedia:[...new Map(
      [...target.providerMedia??[],...source.providerMedia??[]].sort((a,b)=>BigInt(a.revision)<BigInt(b.revision)?-1:1)
        .map(snapshot=>[snapshot.provider+':'+snapshot.placeId,snapshot])).values()]}:{}),
    ...((target.suppressedMediaIds?.length||source.suppressedMediaIds?.length)?{suppressedMediaIds:[...new Set([
      ...target.suppressedMediaIds??[],...source.suppressedMediaIds??[]])]}:{}),
    ...(()=>{const side=Object.hasOwn(target.corrections,'facility')&&request.choices.facility!=='SOURCE'?target:
      Object.hasOwn(source.corrections,'facility')?source:undefined;
      return side?.facilityCorrections?{facilityCorrections:side.facilityCorrections}:{};})(),
    ...(()=>{const kept=new Map([...contributions.values()].map(c=>[c.key,c]));
      const marks=[...target.producerMarks??[],...source.producerMarks??[]].filter(m=>kept.has(m.key)&&!kept.get(m.key)!.withdrawn);
      const merged=new Map<string,ProducerMark>();for(const mark of marks){const previous=merged.get(mark.key);merged.set(mark.key,previous?joinMarks(previous,mark):mark);}
      return merged.size?{producerMarks:[...merged.values()].sort((a,b)=>a.key.localeCompare(b.key))}:{};})(),
    // People's confirmations move with the identity; each still holds only while its value is the one shown.
    ...((target.confirmations?.length||source.confirmations?.length)?{confirmations:[...new Map([...source.confirmations??[],...target.confirmations??[]]
      .map(c=>[pathKey(c)+'\0'+c.valueSha256,c])).values()].slice(-100)}:{}),
    corrections:RecordFieldsSchema.partial().strict().parse(corrections),contributions:[...contributions.values()],
    priorEditions:retainedEditions([...contributions.values()],[...target.priorEditions??[],...source.priorEditions??[],...target.contributions,...source.contributions])};
  return {...next,record:resolveRecordState(next)};
}

/** Relationships in retained source inputs and human overrides move with a
 * merged identity too, so a later source refresh cannot resurrect an alias. */
export function replaceRecordReferences(state:RecordState,sourceId:string,targetId:string):RecordState{
  const replace=(value:string|null)=>value===sourceId?targetId:value;
  const fields=(input:RecordState['corrections']):RecordState['corrections']=>{
    const result={...input};
    for(const key of ['parentId','sectorId','parkingId'] as const)if(Object.hasOwn(result,key))result[key]=replace(result[key]??null);
    if(result.climb)result.climb={...result.climb,sectorId:replace(result.climb.sectorId),areaId:replace(result.climb.areaId),
      regionId:replace(result.climb.regionId),rockId:replace(result.climb.rockId),routeId:replace(result.climb.routeId)};
    if(result.characteristics)result.characteristics=result.characteristics.map(value=>value.key==='START_POSITION'||value.key==='FINISH_RULE'
      ?CharacteristicMutationValueSchema.parse({...value,value:{observations:value.value.observations.map(observation=>({...observation,
        ...(observation.relatedClimbId?{relatedClimbId:replace(observation.relatedClimbId)}:{})}))}}):value);
    for(const key of ['sectorIds','segmentIds','rockIds'] as const)if(result[key])result[key]=[...new Set(result[key]!.map(id=>replace(id)!))];
    if(result.route)result.route={...result.route,
      pitchIds:[...new Set(result.route.pitchIds.map(id=>replace(id)!))],variantOfId:replace(result.route.variantOfId),
      startSegmentIds:result.route.startSegmentIds.map(id=>replace(id)!),
      descents:result.route.descents.map(d=>({...d,steps:d.steps.map(step=>step.kind==='WALK'?{...step,segmentIds:step.segmentIds.map(id=>replace(id)!)}:step)}))};
    if(result.media)result.media=result.media.map(media=>({...media,problemIds:[...new Set(media.problemIds.map(id=>replace(id)!))],
      ...(media.presentation?{presentation:TopoPresentationSchema.parse({...media.presentation,routes:media.presentation.routes.map(route=>({...route,problemId:replace(route.problemId)!,...('climb' in route?{climb:{...route.climb,id:replace(route.climb.id)!}}:{})}))})}:{})}));
    return result;
  };
  return {...state,record:ClimbingRecordSchema.parse({...state.record,...fields(state.record)}),
    ...(state.derivedAccessId?{derivedAccessId:replace(state.derivedAccessId)!}:{}),
    ...(state.derivations?{derivations:fields(state.derivations)}:{}),
    ...(state.providerMedia?{providerMedia:state.providerMedia.map(snapshot=>({...snapshot,media:fields({media:snapshot.media}).media!}))}:{}),
    corrections:fields(state.corrections),contributions:state.contributions.map(c=>({...c,fields:RecordFieldsSchema.parse(fields(c.fields))})),
    ...(state.priorEditions?{priorEditions:state.priorEditions.map(c=>({...c,fields:RecordFieldsSchema.parse(fields(c.fields))}))}:{})};
}

// Validate identifiers only. No spatial inference or preferred territory.
export async function administrativeMember(country:string,region:string|null):Promise<boolean>{
  if(typeof country!=='string'||!/^country:[A-Z]{2}$/u.test(country))return false;
  const {COUNTRIES,REGION_LOADERS}=await import('@topomare/administrative-areas');
  const code=country.slice(8);
  if(!COUNTRIES.some(c=>c.id===code))return false;
  if(region===null)return true;
  const load=REGION_LOADERS[code];
  return !!load&&(await load()).some(r=>r.country===code&&'region:'+r.id===region);
}
