import {z} from 'zod';
import {CharacteristicMutationValueSchema,CHARACTERISTIC_DEFINITIONS} from './characteristics.js';
import {LineSchema,CoordinateSchema,DevelopmentStageSchema} from './model.js';

export const ParkingClaimSchema=z.object({name:z.string().trim().min(1).max(240),
  point:CoordinateSchema.nullable(),where:z.string().max(10_000).nullable()}).strict();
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
export const SourceCharacteristicClaimSchema=z.discriminatedUnion('key',[
  CharacteristicMutationValueSchema.options[0].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[1].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[2].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[3].extend(ClaimMetadata).strict(),
  CharacteristicMutationValueSchema.options[4].extend(ClaimMetadata).strict(),
]);

export const CORE_SOURCE_FIELDS=['served_by_parking','approach_route','characteristic','development_stage'] as const;
/** Unknown source fields remain evidence; known shared fields must be usable. */
export function validateCoreSourceClaim(subjectKind:string,field:string,value:unknown):void{
  const kind=subjectKind.toUpperCase(),placeKind=['WALL','CRAG'].includes(kind)?'SECTOR':['ROUTE','PITCH'].includes(kind)?'PROBLEM':kind;
  if(field==='served_by_parking'||field==='approach_route'){
    if(placeKind!=='SECTOR')throw Error('Access belongs to a sector');
    (field==='served_by_parking'?ServedByParkingClaimSchema:ApproachClaimSchema).parse(value);
  }else if(field==='development_stage')DevelopmentStageSchema.parse(value);
  else if(field==='characteristic'){
    const claim=SourceCharacteristicClaimSchema.parse(value);
    const key=claim.key as keyof typeof CHARACTERISTIC_DEFINITIONS;
    if(!(CHARACTERISTIC_DEFINITIONS[key].appliesTo as readonly string[]).includes(placeKind))
      throw Error('Characteristic does not apply to this subject');
  }
}
