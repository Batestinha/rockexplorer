import {z} from 'zod';
import {PendingSourceAssessmentSchema} from './ingestion-preparation.js';

const Id=z.string().min(1).max(512).regex(/^[^\s\x00-\x1f\x7f]+$/u);
const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
/** 2.11.0: the ancestor a source whereabouts was inherited from, as a record view shows it: by id, else (a delivered id
 * can be an alias of the owner's record) the nearest ancestor of that kind. Undefined when the text is the record's own. */
export function locationHintOrigin<A extends {id:string;name:string;kind:string}>(ancestors:readonly A[],
  hint:{inheritedFrom?:{id:string;kind:string}|undefined}|undefined):A|undefined{
  const from=hint?.inheritedFrom;if(!from)return undefined;
  return ancestors.find(a=>a.id===from.id)??[...ancestors].reverse().find(a=>a.kind===from.kind);
}
export const ClimbElementSchema=z.enum(['name','photograph','line','location','sector','area','region']);
export const ClimbOmissionSchema=z.object({
  element:ClimbElementSchema,reason:z.string().trim().min(1).max(2000),
  sourceDocumentId:z.string().uuid(),sourceSha256:Sha,
  assessmentId:z.string().uuid(),evidenceSha256:Sha,
}).strict();
export const PendingLineSourceSchema=z.object({
  sourceDocumentId:z.string().uuid(),sourceSha256:Sha,
  /** A publisher original and the corresponding registered original before cleanup. */
  originalPhotoSha256:Sha.optional(),projectedPhotoSha256:Sha.optional(),
  evidenceIds:z.array(Id).min(1).max(64).refine(ids=>new Set(ids).size===ids.length,'Each evidence ID once'),
}).strict().refine(source=>Boolean(source.originalPhotoSha256)===Boolean(source.projectedPhotoSha256),
  'A scoped pending photo needs both original identities');
export const ClimbProcessingSchema=z.object({
  key:Id,element:z.enum(['name','photograph','line','location','sector','area','region','source_review','container_maps','access','topo_render']),
  status:z.enum(['PENDING','FAILED']),reason:z.string().trim().min(1).max(2000),
  /** The source prints a line still awaiting preparation. This is neither a drawing nor a verified omission. */
  source:PendingLineSourceSchema.optional(),
  /** Unlike a line, this concerns the named sector's entire captured inventory. */
  sourceAssessment:PendingSourceAssessmentSchema.optional(),
}).strict().refine(work=>(!work.source||work.element==='line'&&work.status==='PENDING')&&
  (!work.sourceAssessment||['location','container_maps'].includes(work.element)&&work.status==='PENDING'&&!work.source),
  'Source-bound pending work names a line or a scoped assessment');
/** Organisational ancestry and physical associations are separate. Unknown is
 * null, never a fabricated container or a coordinate borrowed from its region. */
export const ClimbDetailsSchema=z.object({
  schemaVersion:z.literal(1),sectorId:Id.nullable(),areaId:Id.nullable(),regionId:Id.nullable(),
  ownership:z.enum(['ROCK','SECTOR']).optional(),
  rockId:Id.nullable(),routeId:Id.nullable(),
  /** A source-supported whereabouts description, never a fabricated point.
   * This can identify a broad place even when no valid ancestry is known. */
  locationHint:z.object({description:z.string().trim().min(1).max(4000),
    evidenceIds:z.array(Id).min(1).max(1000),
    /** 2.11.0: set when the text is an ancestor's own whereabouts (the nearest one stating any), never the climb's, so a
     * reader attributes it ("Localização indicada pela fonte (área Casa da Pirolita)"). Optional: readers vendor first. */
    inheritedFrom:z.object({id:Id,kind:z.enum(['BOULDER','CLIFF','SECTOR','AREA','REGION'])}).strict().optional()}).strict().optional(),
  omissions:z.array(ClimbOmissionSchema).max(7),
  processing:z.array(ClimbProcessingSchema).max(512).optional(),
  drawings:z.array(z.object({photoId:Id,photoSha256:Sha,
    points:z.array(z.object({x:z.number().finite().min(0).max(1),y:z.number().finite().min(0).max(1)}).strict()).min(2).max(4096),
    label:z.string().trim().min(1).max(100).optional(),
  }).strict()).max(256),
}).strict();
export type ClimbDetails=z.infer<typeof ClimbDetailsSchema>;
export type ClimbElement=z.infer<typeof ClimbElementSchema>;
