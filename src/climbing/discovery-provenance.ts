import {z} from 'zod';
import {OpportunityScopeSchema,SearchTargetSchema} from './place-domain.js';
const Identity=z.string().min(1).max(512);
/** Immutable lineage retained by the resulting place after its lead disappears. */
export const DiscoveryOriginSchema=z.object({leadId:Identity,leadKind:z.enum(['SEARCH_AREA','OPPORTUNITY']),scope:OpportunityScopeSchema,
  target:SearchTargetSchema,outcome:z.literal('SUCCEEDED'),consumedAt:z.string().datetime({offset:true}),
  sourceOwner:z.enum(['ROCKEXPLORER','ROCKDEV']),sourceCandidateId:z.string().uuid().optional(),
  sourceSha256:z.string().regex(/^[a-f0-9]{64}$/u).optional(),pipeline:z.string().min(1).max(100).optional(),
  title:z.string().max(500).optional(),url:z.string().url().max(2000).nullable().optional()}).strict();
export type DiscoveryOrigin=z.infer<typeof DiscoveryOriginSchema>;
export const DiscoveryOriginsRequestSchema=z.object({placeId:Identity,origins:z.array(DiscoveryOriginSchema).min(1).max(100)}).strict();
export const DiscoveryOriginsReceiptSchema=z.object({placeId:Identity,revision:z.number().int().nonnegative(),added:z.number().int().nonnegative()}).strict();
