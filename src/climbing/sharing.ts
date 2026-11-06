import {z} from 'zod';
import {RecordIdSchema,DevelopmentStageSchema,VisibilitySchema} from './model.js';

/** Effective access includes every structural parent. There is no separate
 * application publication decision for a canonical climbing record. */
export const ClimbingSharingSchema=z.object({id:RecordIdSchema,revision:z.number().int().nonnegative().safe(),
  stage:DevelopmentStageSchema,audiences:z.array(VisibilitySchema).max(3)}).strict();
export type ClimbingSharing=z.infer<typeof ClimbingSharingSchema>;
