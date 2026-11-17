import {z} from 'zod';

const Id=z.string().min(1).max(512).regex(/^[^\s\x00-\x1f\x7f]+$/u);
const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
export const ClimbElementSchema=z.enum(['name','photograph','line','location','sector','area','region']);
export const ClimbOmissionSchema=z.object({
  element:ClimbElementSchema,reason:z.string().trim().min(1).max(2000),
  sourceDocumentId:z.string().uuid(),sourceSha256:Sha,
  assessmentId:z.string().uuid(),evidenceSha256:Sha,
}).strict();
export const ClimbProcessingSchema=z.object({
  key:Id,element:z.enum(['name','photograph','line','location','sector','area','region','source_review','container_maps','access','topo_render']),
  status:z.enum(['PENDING','FAILED']),reason:z.string().trim().min(1).max(2000),
}).strict();
/** Organisational ancestry and physical associations are separate. Unknown is
 * null, never a fabricated container or a coordinate borrowed from its region. */
export const ClimbDetailsSchema=z.object({
  schemaVersion:z.literal(1),sectorId:Id.nullable(),areaId:Id.nullable(),regionId:Id.nullable(),
  ownership:z.enum(['ROCK','SECTOR']).optional(),
  rockId:Id.nullable(),routeId:Id.nullable(),
  /** A source-supported whereabouts description, never a fabricated point.
   * This can identify a broad place even when no valid ancestry is known. */
  locationHint:z.object({description:z.string().trim().min(1).max(4000),
    evidenceIds:z.array(Id).min(1).max(1000)}).strict().optional(),
  omissions:z.array(ClimbOmissionSchema).max(7),
  processing:z.array(ClimbProcessingSchema).max(512).optional(),
  drawings:z.array(z.object({photoId:Id,photoSha256:Sha,
    points:z.array(z.object({x:z.number().finite().min(0).max(1),y:z.number().finite().min(0).max(1)}).strict()).min(2).max(4096),
    label:z.string().trim().min(1).max(100).optional(),
  }).strict()).max(256),
}).strict();
export type ClimbDetails=z.infer<typeof ClimbDetailsSchema>;
export type ClimbElement=z.infer<typeof ClimbElementSchema>;
