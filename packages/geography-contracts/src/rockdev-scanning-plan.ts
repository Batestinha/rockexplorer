// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { Sha256Schema } from './common.js';
export const ScanPolicyCoverageSchema=z.object({
  maskSha256:Sha256Schema,sourceValidCorePixels:z.number().int().nonnegative(),
  policyExcludedCorePixels:z.number().int().nonnegative(),eligibleValidCorePixels:z.number().int().nonnegative(),
}).strict().refine(v=>v.eligibleValidCorePixels<=v.sourceValidCorePixels,'Eligible pixels cannot exceed source validity');
