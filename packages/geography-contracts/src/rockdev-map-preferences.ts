// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
export const RockdevPoiCategorySchema=z.enum(['OUTDOORS','TRANSPORT','FACILITIES','FOOD','STAY','OTHER']);

export type RockdevPoiCategory=z.infer<typeof RockdevPoiCategorySchema>;
