import {z} from 'zod';
import {CharacteristicMutationValueSchema} from './characteristics.js';
import {ClimbingRecordSchema,RecordIdSchema,RevisionSchema,type ClimbingRecord} from './model.js';

export const ProblemLifecycleCommandSchema=z.object({operation:z.literal('PROBLEM_LIFECYCLE'),id:RecordIdSchema,
  expectedRevision:RevisionSchema,action:z.enum(['ARCHIVE','RESTORE'])}).strict();

export const ProblemCreationSchema=z.object({mutationId:z.string().uuid(),problemName:z.string().trim().max(240).nullable(),
  description:z.string().max(100_000).nullable().optional(),gradeSystem:z.string().max(100).optional(),gradeValue:z.string().max(100).optional(),
  characteristics:z.array(CharacteristicMutationValueSchema).max(32),observedAt:z.string().datetime({offset:true}),
  targetCatalogEntityId:z.string().uuid().optional(),baseCatalogVersion:z.number().int().nonnegative().optional()}).strict();
export function problemCreationRecord(id:string,parentId:string,raw:z.input<typeof ProblemCreationSchema>):ClimbingRecord{
  const input=ProblemCreationSchema.parse(raw);
  return ClimbingRecordSchema.parse({id,revision:1,kind:'PROBLEM',parentId,name:input.problemName||'Unnamed problem',description:input.description??'',
    visibility:'PRIVATE',stage:'DEVELOPMENT_STARTED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    grade:input.gradeValue?{system:input.gradeSystem??'Font',value:input.gradeValue}:null,
    characteristics:input.characteristics,sources:[],media:[],establishment:[],sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
