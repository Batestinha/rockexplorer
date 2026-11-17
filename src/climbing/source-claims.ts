import {z} from 'zod';
import {RopedClimbSchema,CliffDetailsSchema,isRopedClimb} from './roped-model.js';
import {CharacteristicMutationValueSchema} from './characteristics.js';
import {ADDITIONAL_CHARACTERISTIC_SCHEMAS,StartPositionValueSchema,FinishRuleValueSchema} from './characteristic-details.js';
import {RecordInformationSchema,assertRecordInformation} from './record-information.js';
import {canonicalSourceKind,climbingCharacteristicAppliesTo} from './characteristic-registry.js';
import {ClimbingKindSchema,LineSchema,CoordinateSchema,DevelopmentStageSchema} from './model.js';

export const ParkingClaimSchema=z.object({name:z.string().trim().min(1).max(240),
  point:CoordinateSchema.nullable(),where:z.string().max(10_000).nullable(),
  /** The parking is this source subject (a parking place the source also states): the sector joins that one PARKING. */
  sourceSubjectId:z.string().trim().min(1).max(240).optional()}).strict();
export const ServedByParkingClaimSchema=z.object({schemaVersion:z.literal(1),parking:ParkingClaimSchema,
  evidence:z.string().trim().min(1).max(10_000)}).strict();
const Stars=z.union([z.literal(1),z.literal(2),z.literal(3)]).nullable();
export const ApproachClaimSchema=z.object({schemaVersion:z.literal(1),name:z.string().trim().min(1).max(240).nullable(),
  parking:ParkingClaimSchema.nullable(),directions:z.string().max(10_000).nullable(),
  minutes:z.number().finite().positive().max(10_000).nullable(),metres:z.number().finite().positive().max(100_000).nullable(),
  steepnessStars:Stars,safetyStars:Stars,line:LineSchema.nullable(),lineOrigin:z.literal('linked-map').nullable(),
}).strict().superRefine((value,ctx)=>{
  if(Boolean(value.line)!==Boolean(value.lineOrigin))ctx.addIssue({code:'custom',message:'A source line must retain its origin'});
  if(!value.line&&!value.directions?.trim())ctx.addIssue({code:'custom',message:'An approach needs stated directions or a source line'});
});
const ClaimMetadata={schemaVersion:z.literal(1),evidence:z.string().trim().min(1).max(10_000)};
const RelatedSourceSubject=z.string().trim().min(1).max(240).optional();
export const SourceStartPositionValueSchema=StartPositionValueSchema.extend({observations:z.array(
  StartPositionValueSchema.shape.observations.element.omit({relatedClimbId:true}).extend({relatedSourceSubjectId:RelatedSourceSubject}).strict()).min(1).max(32)});
export const SourceFinishRuleValueSchema=FinishRuleValueSchema.extend({observations:z.array(
  FinishRuleValueSchema.shape.observations.element.omit({relatedClimbId:true}).extend({relatedSourceSubjectId:RelatedSourceSubject}).strict()).min(1).max(32)});
export const SourceCharacteristicClaimSchema=z.discriminatedUnion('key',[
  CharacteristicMutationValueSchema.options[0].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[1].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[2].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[3].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[4].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[5].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[6].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[7].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[8].extend(ClaimMetadata).strict(),
  ...ADDITIONAL_CHARACTERISTIC_SCHEMAS.slice(0,11).map(schema=>schema.extend(ClaimMetadata).strict()),
  ADDITIONAL_CHARACTERISTIC_SCHEMAS[11].extend({...ClaimMetadata,value:SourceStartPositionValueSchema}).strict(),
  ADDITIONAL_CHARACTERISTIC_SCHEMAS[12].extend({...ClaimMetadata,value:SourceFinishRuleValueSchema}).strict(),
]);

/** A problem the guide prints as a variant of another on the same boulder ("Karma da Serra (stand start)"). The main
 * problem is named by its source subject in the same source; the qualifier is the printed one. */
export const VariantOfClaimSchema=z.object({schemaVersion:z.literal(1),mainSourceSubjectId:z.string().trim().min(1).max(240),
  // Five delivered claims carry printed: null (2026-11-10 production); a stored fact must always parse.
  qualifier:z.string().trim().min(1).max(240),printed:z.string().trim().max(10_000).nullable()}).strict();
export const VARIANT_OF_FIELD='source_variant_of';
export const SourcePitchSequenceSchema=z.object({schemaVersion:z.literal(1),
  pitchSourceSubjectIds:z.array(z.string().trim().min(1).max(240)).max(100),
  sequenceComplete:z.boolean(),statedPitchCount:z.number().int().positive().max(100).nullable(),
}).strict().superRefine((v,ctx)=>{
  if(new Set(v.pitchSourceSubjectIds).size!==v.pitchSourceSubjectIds.length||v.sequenceComplete&&(!v.pitchSourceSubjectIds.length||v.statedPitchCount!==null&&v.statedPitchCount!==v.pitchSourceSubjectIds.length))
    ctx.addIssue({code:'custom',message:'A complete sequence lists every pitch once in climbing order'});
});
export const CORE_SOURCE_FIELDS=['served_by_parking','approach_route','characteristic','record_information','development_stage',VARIANT_OF_FIELD,'roped_climb','pitch_sequence','cliff_details'] as const;
/** Unknown source fields remain evidence; known shared fields must be usable. */
export function validateCoreSourceClaim(subjectKind:string,field:string,value:unknown):void{
  const placeKind=canonicalSourceKind(subjectKind);
  if(field==='record_information'){assertRecordInformation(placeKind,RecordInformationSchema.parse(value));return;}
  if(field==='roped_climb'){
    if(!isRopedClimb(placeKind))throw Error('Roped facts belong to a route or pitch');RopedClimbSchema.parse(value);return;
  }
  if(field==='pitch_sequence'){
    if(placeKind!=='ROUTE')throw Error('Pitch sequences belong to routes');SourcePitchSequenceSchema.parse(value);return;
  }
  if(field==='cliff_details'){
    if(placeKind!=='CLIFF')throw Error('Cliff measurements belong to cliffs');CliffDetailsSchema.parse(value);return;
  }
  if(field==='served_by_parking'||field==='approach_route'){
    if(placeKind!=='SECTOR')throw Error('Access belongs to a sector');
    (field==='served_by_parking'?ServedByParkingClaimSchema:ApproachClaimSchema).parse(value);
  }else if(field==='development_stage')DevelopmentStageSchema.parse(value);
  else if(field===VARIANT_OF_FIELD){
    if(placeKind!=='PROBLEM')throw Error('Only a problem is a variant of another');
    VariantOfClaimSchema.parse(value);
  }
  else if(field==='characteristic'){
    const claim=SourceCharacteristicClaimSchema.parse(value);
    if(!climbingCharacteristicAppliesTo(claim.key,ClimbingKindSchema.parse(placeKind)))
      throw Error('Characteristic does not apply to this subject');
  }
}
