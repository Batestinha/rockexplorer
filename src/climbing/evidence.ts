import {z} from 'zod';
import {RecordIdSchema} from './model.js';
import {ReviewedFactRevisionV1Schema} from './spatial-observations.js';

/** Current, authorized source evidence. Producer identity remains part of every
 * reference; an observation UUID alone never crosses a producer boundary. */
export const ClimbingEvidenceSchema=z.object({id:RecordIdSchema,revision:z.number().int().nonnegative().safe(),
  facts:z.array(z.object({sourceSystem:z.enum(['CLIMBING_INGEST','ROCKDEV']),sourceId:z.string().uuid(),
    sequence:z.string().regex(/^\d{1,19}$/u),receivedAt:z.string().datetime({offset:true}),fact:ReviewedFactRevisionV1Schema}).strict()).max(5000),
}).strict();
