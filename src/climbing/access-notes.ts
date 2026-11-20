import {z} from 'zod';
import {ObsoleteSchema} from './obsolete-mark.js';
import {VerificationSchema} from './unverified.js';
const Id=z.string().min(1).max(512);
const Description={id:Id,name:z.string().min(1).max(240),notes:z.string().max(100_000),
  sources:z.array(z.object({sourceId:Id,subjectId:Id}).strict()).max(4096)};
/** Source estimates remain separate from distances calculated from a traced path. */
export const SourceAccessEstimateSchema=z.object({minutes:z.number().positive().max(10_000).nullable(),
  metres:z.number().positive().max(100_000).nullable(),lineOrigin:z.literal('linked-map').nullable(),
  guideEvidence:z.object({sourceId:z.string().uuid(),edition:z.string().uuid(),recordedAt:z.string().datetime({offset:true}),evidenceId:z.string().uuid()}).strict().optional(),
  originalLine:z.array(z.tuple([z.number(),z.number()])).min(2).max(65536).optional()}).strict();
export const UnmappedAccessSchema=z.object({
  parkings:z.array(z.object({...Description,placeIds:z.array(Id).max(4096),obsolete:ObsoleteSchema.optional(),verification:VerificationSchema.optional()}).strict()).max(10_000),
  approaches:z.array(z.object({...Description,sectorId:Id,parkingId:Id.nullable(),
    estimate:SourceAccessEstimateSchema.optional(),obsolete:ObsoleteSchema.optional(),verification:VerificationSchema.optional()}).strict()).max(10_000),
}).strict();
export type UnmappedAccess=z.infer<typeof UnmappedAccessSchema>;
export function unmappedAccessForPlaces(access:UnmappedAccess,placeIds:ReadonlySet<string>):UnmappedAccess{
  return {parkings:access.parkings.filter(p=>p.placeIds.some(id=>placeIds.has(id))),
    approaches:access.approaches.filter(a=>placeIds.has(a.sectorId))};
}
