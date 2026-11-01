import {z} from 'zod';
import {GeographicSearchEntrySchema,GeographicSearchSnapshotSchema} from './rockdev-search.js';

export const GeographicSearchQuerySchema=z.object({q:z.string().trim().max(240),limit:z.coerce.number().int().min(1).max(100).default(25),
  geographicCursor:z.string().min(1).max(2048).optional(),longitude:z.coerce.number().min(-180).max(180).optional(),latitude:z.coerce.number().min(-90).max(90).optional()}).strict();
export type GeographicSearchQuery=z.infer<typeof GeographicSearchQuerySchema>;
export const GeographicSearchResultSchema=z.object({state:z.enum(['READY','UNAVAILABLE','NOT_REQUESTED']),entries:GeographicSearchEntrySchema.array().max(100),
  nextCursor:z.string().max(2048).nullable(),message:z.string().max(500).nullable(),snapshot:GeographicSearchSnapshotSchema.nullable(),coverage:z.enum(['PORTUGAL','UNAVAILABLE'])}).strict();
export type GeographicSearchResult=z.infer<typeof GeographicSearchResultSchema>;
