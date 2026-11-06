import {z} from 'zod';
import {RecordIdSchema,RevisionSchema,type Visibility} from './model.js';
import {ClimbingEvidenceSchema} from './evidence.js';
import {canonicalValue,resolveRecordState,type RecordState} from './record-state.js';

export const SourceReviewFieldSchema=z.enum(['name','description','spatial','grade','characteristics','stage']);
export const ClimbingSourceReviewSchema=z.object({id:RecordIdSchema,revision:RevisionSchema,evidence:ClimbingEvidenceSchema,
  sources:z.array(z.object({key:RecordIdSchema,withdrawn:z.boolean(),scannerDerived:z.boolean()}).strict()).max(4096),
  fields:z.array(z.object({field:SourceReviewFieldSchema,currentValue:z.unknown(),sourceValue:z.unknown(),
    corrected:z.boolean(),conflictingSources:z.boolean()}).strict()).max(6)}).strict()
  .refine(value=>value.id===value.evidence.id&&value.revision===value.evidence.revision,'Source review must bind one record revision');

/** Source differences and retained human corrections are a view of the owner
 * state. Resetting a correction uses the ordinary revision-checked edit command;
 * applications never import the incoming value into a second authority. */
export function sourceReview(state:RecordState,evidence:z.infer<typeof ClimbingEvidenceSchema>,scope:readonly Visibility[]){
  const contributions=state.contributions.filter(c=>scope.includes(c.fields.visibility));
  return ClimbingSourceReviewSchema.parse({id:state.record.id,revision:state.record.revision,evidence,
    sources:contributions.map(c=>({key:c.key,withdrawn:c.withdrawn,scannerDerived:c.fields.establishment.some(e=>e.scannerDerived)})),
    fields:contributions.some(c=>!c.withdrawn)?SourceReviewFieldSchema.options.map(field=>{
      const corrections={...state.corrections};delete corrections[field];
      const sourceValue=resolveRecordState({...state,contributions,corrections})[field],
        values=contributions.filter(c=>!c.withdrawn).map(c=>canonicalValue(c.fields[field]));
      return {field,currentValue:state.record[field],sourceValue,corrected:Object.hasOwn(state.corrections,field),
        conflictingSources:new Set(values).size>1};
    }):[]});
}
