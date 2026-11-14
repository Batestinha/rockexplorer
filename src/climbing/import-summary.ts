import {z} from 'zod';

/** Counts accepted, canonical climb identities. Context and revisions are not imports. */
export const ClimbImportSummarySchema=z.object({
  contract:z.literal('rocksuite.import-summary.v1'),sourceId:z.string().uuid().nullable(),
  imported:z.number().int().nonnegative(),complete:z.number().int().nonnegative(),incomplete:z.number().int().nonnegative(),
  through:z.string().regex(/^\d+$/u),
}).strict().refine(v=>v.imported===v.complete+v.incomplete,'Every imported climb has a completeness state');
