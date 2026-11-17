import {z} from 'zod';
import {ClimbingRecordSchema,RevisionSchema,type ClimbingRecord,type RecordPatch} from './model.js';
import {CharacteristicMutationValueSchema,CharacteristicKeySchema} from './characteristics.js';
import {RecordInformationSchema,INFORMATION_FIELDS,informationAppliesTo} from './record-information.js';
import {climbingCharacteristicAppliesTo} from './characteristic-registry.js';
import {canonicalValue,CoreConflict} from './record-state.js';
import {isClimb} from './roped-model.js';

const Basis={mutationId:z.string().uuid(),expectedRevision:RevisionSchema};
const values=ClimbingRecordSchema.innerType().shape;
export const FieldEditSchema=z.discriminatedUnion('field',[
  z.object({...Basis,field:z.literal('NAME'),value:values.name}).strict(),
  z.object({...Basis,field:z.literal('DESCRIPTION'),value:values.description}).strict(),
  z.object({...Basis,field:z.literal('GRADE'),value:values.grade}).strict(),
  z.object({...Basis,field:z.literal('INFORMATION'),key:z.enum(INFORMATION_FIELDS),value:z.unknown()}).strict(),
  z.object({...Basis,field:z.literal('CHARACTERISTIC'),key:CharacteristicKeySchema.exclude(['APPROACH_DISTANCE']),
    value:CharacteristicMutationValueSchema.nullable()}).strict(),
]).superRefine((edit,ctx)=>{
  if(edit.field==='CHARACTERISTIC'&&edit.value&&edit.value.key!==edit.key)
    ctx.addIssue({code:'custom',message:'Characteristic value must match the edited key'});
  if(edit.field==='INFORMATION'){
    const result=RecordInformationSchema.shape[edit.key].unwrap().safeParse(edit.value);
    if(!result.success)for(const issue of result.error.issues)ctx.addIssue({...issue,path:['value',...issue.path]});
  }
});
export type FieldEdit=z.infer<typeof FieldEditSchema>;
export type FieldTarget=FieldEdit extends infer Edit?Edit extends FieldEdit?Omit<Edit,'value'|'expectedRevision'|'mutationId'>:never:never;

export function fieldValue(record:ClimbingRecord,target:FieldTarget):unknown{
  if(target.field==='NAME')return record.name;
  if(target.field==='DESCRIPTION')return record.description;
  if(target.field==='GRADE'){
    if(!isClimb(record.kind))throw new CoreConflict('DELIVERY_CONFLICT','Only a climb has a grade');
    return record.grade;
  }
  if(target.field==='INFORMATION'){
    if(!informationAppliesTo(target.key,record.kind))throw new CoreConflict('DELIVERY_CONFLICT','Information does not apply to this record');
    return record.information?.[target.key]??[];
  }
  if(!climbingCharacteristicAppliesTo(target.key,record.kind))throw new CoreConflict('DELIVERY_CONFLICT','Characteristic does not apply to this record');
  return record.characteristics.find(value=>value.key===target.key)??null;
}
/** Editing one field can coexist with an unrelated edit. Its retained owner
 * revision proves the value the editor saw; source provenance stays untouched. */
export function fieldPatch(current:ClimbingRecord,basis:ClimbingRecord,edit:FieldEdit):RecordPatch{
  if(current.id!==basis.id||basis.revision!==edit.expectedRevision||current.revision<basis.revision||
    current.kind!==basis.kind||canonicalValue(fieldValue(current,edit))!==canonicalValue(fieldValue(basis,edit)))
    throw new CoreConflict('REVISION_CONFLICT','This field changed after the draft began');
  if(edit.field==='NAME')return {name:edit.value};
  if(edit.field==='DESCRIPTION')return {description:edit.value};
  if(edit.field==='GRADE')return {grade:edit.value};
  if(edit.field==='INFORMATION')return {information:RecordInformationSchema.parse({schemaVersion:1,...current.information,[edit.key]:edit.value})};
  return {characteristics:[...current.characteristics.filter(value=>value.key!==edit.key),...(edit.value?[edit.value]:[])]};
}
