import {z} from 'zod';

/** Explicit negotiation keeps the existing strict v1 Rules 8/9 capability
 * response unchanged for older readers/producers. This advertises only the
 * effective independently reader-checked owner gate, not permission to send. */
export const ClimbDocumentaryCapabilitySchema=z.object({
  contract:z.literal('rocksuite.climb-delivery-documentary-capability.v1'),
  documentaryPhotos:z.boolean(),
}).strict();
export type ClimbDocumentaryCapability=z.infer<typeof ClimbDocumentaryCapabilitySchema>;
