import {z} from 'zod';
import {QualityCharacteristicValueV1Schema} from './characteristics.js';
import {ClimbingRecordSchema,ClimbingKindSchema,RecordIdSchema,RevisionSchema,VisibilitySchema,DevelopmentStageSchema} from './model.js';

const Common={id:RecordIdSchema,revision:RevisionSchema,available:z.boolean(),aliases:z.array(RecordIdSchema).max(250000)};
const Cursor={through:z.string().regex(/^\d{1,19}$/u),hasMore:z.boolean()};
export const ClimbingReplicaProvenanceSchema=z.object({sequence:z.string().regex(/^\d{1,19}$/u),
  actor:z.string().min(1).max(512),decisionId:z.string().min(1).max(512),mutationId:z.string().uuid(),
  occurredAt:z.string().datetime({offset:true})}).strict();
/** Specialist replicas are disposable owner projections. The community worker
 * gets only the identity and grade fields it needs; it cannot edit records or
 * use this credential to authorize a human read. */
export const ClimbingReplicaSchema=z.discriminatedUnion('consumer',[
  z.object({consumer:z.literal('rockdev-cache'),...Cursor,entries:z.array(z.object({...Common,record:ClimbingRecordSchema,createdAt:z.string().datetime({offset:true}).optional(),
    provenance:ClimbingReplicaProvenanceSchema.optional()}).strict()).max(250)}).strict(),
  z.object({consumer:z.literal('rockdb-community'),...Cursor,entries:z.array(z.object({...Common,
    kind:ClimbingKindSchema,visibility:z.literal('PUBLIC'),stage:DevelopmentStageSchema,
    grade:ClimbingRecordSchema.innerType().shape.grade}).strict()).max(250)}).strict(),
]).superRefine((value,ctx)=>{
  if(new Set(value.entries.map(entry=>entry.id)).size!==value.entries.length)
    ctx.addIssue({code:z.ZodIssueCode.custom,message:'Replica identities must be unique'});
  if(value.consumer==='rockdev-cache')for(const entry of value.entries){
    if(entry.id!==entry.record.id||entry.revision!==entry.record.revision)
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'Replica identity and revision must match its record'});
  }
});
export type ClimbingReplica=z.infer<typeof ClimbingReplicaSchema>;
export type ClimbingReplicaConsumer=ClimbingReplica['consumer'];

/** V2 is opt-in: V1's strict consumers continue to receive their original shape.
 * Source references identify evidence to resolve through the authorized evidence
 * API; they do not claim that every source authored the resolved rating. */
export const CommunityReplicaV2Schema=z.object({schemaVersion:z.literal(2),consumer:z.literal('rockdb-community'),...Cursor,
  entries:z.array(z.object({...Common,kind:ClimbingKindSchema,visibility:z.literal('PUBLIC'),stage:DevelopmentStageSchema,
    grade:ClimbingRecordSchema.innerType().shape.grade,quality:QualityCharacteristicValueV1Schema.nullable(),
    sources:ClimbingRecordSchema.innerType().shape.sources}).strict()).max(250),
}).strict().refine(value=>new Set(value.entries.map(e=>e.id)).size===value.entries.length,'Replica identities must be unique');
export type CommunityReplicaV2=z.infer<typeof CommunityReplicaV2Schema>;
