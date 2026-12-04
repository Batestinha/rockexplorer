import {z} from 'zod';

const Id=z.string().min(1).max(512);
const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
const Evidence=z.array(Id).min(1).max(4096);
/** Producer decisions are retained data. The owner never recreates them on read. */
export const SourceAbsenceSchema=z.object({reason:z.string().trim().min(1).max(2000),
  sourceDocumentId:z.string().uuid(),sourceSha256:Sha,assessmentId:z.string().uuid(),evidenceSha256:Sha}).strict();
export type SectorSourceAccessOmission={kind:'PARKING_AND_APPROACH_NOT_STATED';sourceSubjectId:string;
  wholeSourceEvidenceSha256:string;assessment:z.infer<typeof SourceAbsenceSchema>};
const SectorSourceAccessOmissionSchema:z.ZodType<SectorSourceAccessOmission>=z.object({
  kind:z.literal('PARKING_AND_APPROACH_NOT_STATED'),sourceSubjectId:z.string().uuid(),
  wholeSourceEvidenceSha256:Sha,assessment:SourceAbsenceSchema}).strict();
/** Source grouping/maps are evidence. `boundary` describes the retained source
 * observation only; canonical container geometry is derived from children. */
export const ContainerPreparationSchema=z.object({schemaVersion:z.literal(1),neighbourEvidenceIds:Evidence,
  boundary:z.object({basis:z.enum(['GUIDEBOOK','UNKNOWN']),evidenceIds:z.array(Id).max(4096)}).strict(),
  guideMaps:z.discriminatedUnion('status',[
    z.object({status:z.literal('PRESENT'),mapIds:z.array(Id).min(1)}).strict(),
    z.object({status:z.literal('ABSENT'),assessment:SourceAbsenceSchema}).strict(),
  ]),
  access:z.object({complete:z.boolean(),parkingIds:z.array(Id).max(256),approachIds:z.array(Id).max(256),
    missing:z.array(z.enum(['parking','approach','parking_connection','sector_border'])).max(4),
    // This edition gives neither parking nor a walk. Physical access and routing remain open.
    sourceOmission:SectorSourceAccessOmissionSchema.optional()}).strict().optional(),
}).strict();
const Rating=<T extends [string,...string[]]>(values:T)=>z.object({rating:z.enum(values),
  reason:z.string().trim().min(1).max(2000),evidenceIds:Evidence}).strict();
export const ApproachClassificationSchema=z.object({schemaVersion:z.literal(1),owner:z.literal('ROCKINGEST'),
  recipe:z.literal('approach-classification-v1'),assessmentId:z.string().uuid(),
  distance:z.object({metres:z.number().finite().positive().max(100000).nullable(),
    stars:z.union([z.literal(1),z.literal(2),z.literal(3)]).nullable(),basis:z.enum(['GEOMETRY','ESTIMATED_GEOMETRY','SOURCE_STATED','UNKNOWN']),
    evidenceIds:Evidence}).strict(),
  steepness:Rating(['GENTLE','MODERATE','STEEP','UNKNOWN']),exposure:Rating(['LOW','MODERATE','HIGH','UNKNOWN']),
  // Rules 6 (2026-11-19): a producer preference counts only when SOURCE_STATED (the guide says "recommended"/"main access",
  // with evidence). The old ranking output (exposure-steepness-distance-v1) is accepted but is never a statement.
  preference:z.object({policy:z.enum(['exposure-steepness-distance-v1','SOURCE_STATED']),candidateIds:Evidence,
    rank:z.number().int().positive().max(256),preferred:z.boolean(),uncertain:z.boolean()}).strict(),
}).strict().superRefine((value,ctx)=>{
  if((value.distance.metres===null)!==(value.distance.basis==='UNKNOWN')||
    (value.distance.metres===null)!==(value.distance.stars===null))ctx.addIssue({code:'custom',message:'Unknown distance remains unknown'});
});
export const TopoPreparationSchema=z.object({schemaVersion:z.literal(1),owner:z.literal('ROCKINGEST'),
  recipe:z.literal('topo-cleanup-v1'),sourceId:z.string().uuid(),sourceDocumentId:z.string().uuid(),originalSha256:Sha,outputSha256:Sha,
  sourcePages:z.array(z.number().int().positive().max(100000)).min(1).max(256),
  cleanupId:z.string().uuid(),verificationId:z.string().uuid(),
  outcome:z.enum(['CLEANED','ALREADY_CLEAN','ORIGINAL_PRESERVED']),
  reason:z.string().trim().min(1).max(2000),lineMatchingSha256:Sha,
}).strict();
