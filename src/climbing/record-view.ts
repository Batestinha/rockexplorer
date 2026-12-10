import {PendingGuideMapsSchema} from './ingestion-preparation.js';
import {ClimbProcessingSchema} from './climb-details.js';
import {GuideWalkSchema,type GuideWalk} from './guide-walk.js';
import {z} from 'zod';
import {ClimbingRecordSchema,MediaReferenceSchema,RecordIdSchema,ClimbingKindSchema,type ClimbingRecord} from './model.js';
import {RopedClimbSchema} from './roped-model.js';
import {DisplayNameVerificationSchema,VerificationSchema,type Verification} from './unverified.js';
import {CharacteristicMutationValueSchema} from './characteristics.js';
import {EquipmentConditionSchema} from './record-information.js';

export const EXPLORER_RECORD_LIMIT=50000;
export const ROCKSUITE_CONTRACT='rocksuite.contract.v2' as const;
export const AcceptedGuideRevisionSchema=z.object({
  sourceId:RecordIdSchema,revisionId:z.string().uuid(),revision:z.number().int().positive().safe(),
}).strict();
export const ClimbCountsSchema=z.object({climbs:z.number().int().nonnegative(),problems:z.number().int().nonnegative(),
  routes:z.number().int().nonnegative(),pitches:z.number().int().nonnegative()}).strict()
  .refine(c=>c.climbs===c.problems+c.routes,'Pitches are separate from climb totals');
/** Issued by the owner. Transport, auth and offline storage may wrap this value;
 * neither application resolves grades, kinds, ancestry, topo proof or counts. */
export type RecordViewV2={
  contract:'rocksuite.record-view.v2';record:ClimbingRecord;media:ClimbingRecord['media'];
  acceptedGuideRevisions?:z.infer<typeof AcceptedGuideRevisionSchema>[]|undefined;
  ancestors:{id:string;name:string;kind:ClimbingRecord['kind'];verification?:Verification|undefined;guideMaps?:z.infer<typeof PendingGuideMapsSchema>|undefined}[];
  counts:z.infer<typeof ClimbCountsSchema>;credits:{label:string;url?:string|undefined}[];
  /** Whether anything places the record on the map (2.9.0; the owner sends it with CLIMBING_VIEW_LOCATION on). False reads
   * "Por localizar". */
  located?:boolean|undefined;
  children:{id:string;name:string;kind:ClimbingRecord['kind'];grade:string|null;roped?:z.infer<typeof RopedClimbSchema>|undefined;
    /** The child's own unverified readings, so its listed name and grade carry the mark (2.6.0). */
    verification?:Verification|undefined;
    /** Source work and review are child-scoped, including in an ancestor's topo/list. */
    processing?:z.infer<typeof ClimbProcessingSchema>[]|undefined;
    guideMaps?:z.infer<typeof PendingGuideMapsSchema>|undefined;
    review?:'MARKED_PENDING'|undefined;
    /** What its row shows besides name and grade (2.7.0; the owner sends them with CLIMBING_VIEW_CHILD_DETAILS on, after every
     * reader accepts them): description, characteristics, stated equipment condition, pitch count. */
    /** The guide's printed number, as the row's number on a guide drawing. */
    printedLabel?:string|undefined;description?:string|undefined;characteristics?:z.infer<typeof CharacteristicMutationValueSchema>[]|undefined;
    equipment?:z.infer<typeof EquipmentConditionSchema>[]|undefined;pitchCount?:number|undefined;
    /** Whether anything places the child on the map (2.9.0, with CLIMBING_VIEW_LOCATION). */
    located?:boolean|undefined}[];
  access:ClimbingRecord[];walks?:Record<string,GuideWalk>|undefined;
  capabilities:{editFactsIn:'ROCKDEV';voteIn:'ROCKDB';editStartingGrade:boolean;editQuality:false};
  unresolvedSourceFields:string[];possibleDuplicates:{id:string;name:string;evidence:string[]}[];
};
// Keep the public declaration compact: consumers need the contract's named
// types, not repeated expansions of every nested Zod field in each API shape.
export const RecordViewV2Schema:z.ZodType<RecordViewV2,z.ZodTypeDef,unknown>=z.object({contract:z.literal('rocksuite.record-view.v2'),
  record:ClimbingRecordSchema,media:z.array(MediaReferenceSchema),
  acceptedGuideRevisions:z.array(AcceptedGuideRevisionSchema).max(4096).optional(),
  ancestors:z.array(z.object({id:RecordIdSchema,name:z.string(),kind:ClimbingKindSchema,
    verification:DisplayNameVerificationSchema.optional(),guideMaps:PendingGuideMapsSchema.optional()}).strict()).max(35),
  counts:ClimbCountsSchema,
  located:z.boolean().optional(),
  credits:z.array(z.object({label:z.string(),url:z.string().url().optional()}).strict()).max(4096),
  children:z.array(z.object({id:RecordIdSchema,name:z.string(),kind:ClimbingKindSchema,grade:z.string().nullable(),roped:RopedClimbSchema.optional(),
    verification:VerificationSchema.optional(),guideMaps:PendingGuideMapsSchema.optional(),processing:z.array(ClimbProcessingSchema).max(512).optional(),
    review:z.literal('MARKED_PENDING').optional(),printedLabel:z.string().trim().min(1).max(24).optional(),description:z.string().max(100_000).optional(),
    characteristics:z.array(CharacteristicMutationValueSchema).max(32).optional(),equipment:z.array(EquipmentConditionSchema).max(100).optional(),
    pitchCount:z.number().int().positive().max(100).optional(),located:z.boolean().optional()}).strict()).max(EXPLORER_RECORD_LIMIT),
  walks:z.record(GuideWalkSchema).optional(),
  access:z.array(ClimbingRecordSchema).max(EXPLORER_RECORD_LIMIT),
  capabilities:z.object({editFactsIn:z.literal('ROCKDEV'),voteIn:z.literal('ROCKDB'),
    editStartingGrade:z.boolean(),editQuality:z.literal(false)}).strict(),
  unresolvedSourceFields:z.array(z.string()).max(100),
  possibleDuplicates:z.array(z.object({id:RecordIdSchema,name:z.string(),evidence:z.array(z.string())}).strict()).max(100),
}).strict();
