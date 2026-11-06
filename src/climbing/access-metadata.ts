import {z} from 'zod';
import {ApproachPathRecordV3Schema} from './access-v3.js';
import {RockdevAccessProvenanceSchema} from './access-legacy.js';
const Revision=z.number().int().positive().safe();
/** Component bases are owner data. They keep queued field edits attached to the
 * geometry and owner membership that the person actually reviewed. */
export const AccessMetadataSchema=z.object({
  basisRevision:Revision,groupId:z.string().uuid().optional(),identityRevision:Revision.optional(),membershipRevision:Revision.optional(),
  segmentRevision:Revision.optional(),preferenceRevision:Revision.optional(),retiredAt:z.string().datetime({offset:true}).optional(),
  path:ApproachPathRecordV3Schema.pick({geometryRevision:true,notesRevision:true,characteristicsRevision:true,
    characteristics:true,exposure:true,distanceRating:true,sectorBindings:true}).optional(),
  parking:z.object({geometryRevision:Revision,capacity:z.number().int().positive().safe().optional(),
    provenance:RockdevAccessProvenanceSchema}).strict().optional(),
}).strict();
