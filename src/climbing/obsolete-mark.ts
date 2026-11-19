import {z} from 'zod';

/** Why a record is obsolete. LEGACY_PIPELINE: only the retired raw-fact pipeline still holds it and no current delivery
 * uses it. PRODUCER_UPDATE: its producer announced a release that changes it (rocksuite.climb-obsolete.v1) and has not
 * delivered it again yet. `since` is when the owner first marked it; `detail` is the producer's own reason. */
export const ObsoleteReasonSchema=z.enum(['LEGACY_PIPELINE','PRODUCER_UPDATE']);
export const ProducerGenerationSchema=z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/u);
export const ObsoleteSchema=z.object({reason:ObsoleteReasonSchema,since:z.string().datetime({offset:true}),
  sourceIds:z.array(z.string().min(1).max(240)).min(1).max(64),
  producerGeneration:ProducerGenerationSchema.optional(),detail:z.string().min(1).max(200).optional()}).strict()
  .refine(o=>o.reason==='PRODUCER_UPDATE'||o.producerGeneration===undefined&&o.detail===undefined,'Only a producer update names a generation');
export type Obsolete=z.infer<typeof ObsoleteSchema>;
