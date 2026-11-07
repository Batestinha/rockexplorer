import {z} from 'zod';
const Id=z.string().min(1).max(512);
const Description={id:Id,name:z.string().min(1).max(240),notes:z.string().max(100_000),
  sources:z.array(z.object({sourceId:Id,subjectId:Id}).strict()).max(4096)};
/** Source estimates remain separate from distances calculated from a traced path. */
export const SourceAccessEstimateSchema=z.object({minutes:z.number().positive().max(10_000).nullable(),
  metres:z.number().positive().max(100_000).nullable(),lineOrigin:z.literal('linked-map').nullable()}).strict();
export const UnmappedAccessSchema=z.object({
  parkings:z.array(z.object({...Description,placeIds:z.array(Id).max(4096)}).strict()).max(10_000),
  approaches:z.array(z.object({...Description,sectorId:Id,parkingId:Id.nullable(),
    estimate:SourceAccessEstimateSchema.optional()}).strict()).max(10_000),
}).strict();
export type UnmappedAccess=z.infer<typeof UnmappedAccessSchema>;
export function unmappedAccessForPlaces(access:UnmappedAccess,placeIds:ReadonlySet<string>):UnmappedAccess{
  return {parkings:access.parkings.filter(p=>p.placeIds.some(id=>placeIds.has(id))),
    approaches:access.approaches.filter(a=>placeIds.has(a.sectorId))};
}
