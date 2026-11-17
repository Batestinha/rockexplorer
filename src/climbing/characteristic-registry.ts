import {ADDITIONAL_CHARACTERISTIC_SUBJECTS} from './characteristic-details.js';
import {CHARACTERISTIC_DEFINITIONS,type CharacteristicKey} from './characteristics.js';
import {ZodError} from 'zod';
import type {ClimbingKind} from './model.js';

/** Current semantics use canonical kinds. The historical registry in
 * characteristics.ts stays byte-for-byte stable for retained signed deliveries.
 * Value schemas and presentation definitions are shared with that registry. */
const subjects={
  LANDING:['PROBLEM'],HIGHBALL:['PROBLEM'],
  TIDE_DEPENDENT:['PROBLEM','AREA','SECTOR','BOULDER','CLIFF','ROUTE','PITCH'],
  APPROACH_DISTANCE:['APPROACH'],APPROACH_STEEPNESS:['APPROACH'],APPROACH_SAFETY:['APPROACH'],
  SIT_START:['PROBLEM'],TRAVERSE:['PROBLEM'],
  QUALITY:['PROBLEM','ROUTE','PITCH'],ROCK_TYPE:['AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'],
  ...ADDITIONAL_CHARACTERISTIC_SUBJECTS,
} as const satisfies Record<CharacteristicKey,readonly ClimbingKind[]>;
export const CLIMBING_CHARACTERISTIC_DEFINITIONS=Object.fromEntries(
  Object.entries(CHARACTERISTIC_DEFINITIONS).map(([key,value])=>[key,{...value,appliesTo:subjects[key as CharacteristicKey]}]),
) as {[K in CharacteristicKey]:Omit<typeof CHARACTERISTIC_DEFINITIONS[K],'appliesTo'>&{appliesTo:typeof subjects[K]}};
export const SOURCE_CLIMBING_KIND_ALIASES={WALL:'SECTOR',CRAG:'SECTOR',SPORT_ROUTE:'ROUTE',TRAD_ROUTE:'ROUTE',MULTIPITCH_ROUTE:'ROUTE'} as const satisfies Record<string,ClimbingKind>;
export function canonicalSourceKind(value:string):string{
  const upper=value.toUpperCase();
  // Decode retained source vocabulary; LOW_CLIFF is no longer a RockSuite kind.
  if(upper==='LOW_CLIFF')return 'BOULDER';
  return (SOURCE_CLIMBING_KIND_ALIASES as Readonly<Record<string,ClimbingKind>>)[upper]??upper;
}
export const CLIMBING_CHARACTERISTIC_REGISTRY={
  contract:'rockexplorer.characteristics.v1',version:3,definitions:CLIMBING_CHARACTERISTIC_DEFINITIONS,
  sourceKindAliases:SOURCE_CLIMBING_KIND_ALIASES,
} as const;
export function climbingCharacteristicAppliesTo(key:CharacteristicKey,kind:ClimbingKind):boolean{
  return (subjects[key] as readonly ClimbingKind[]).includes(kind);
}
export function assertClimbingCharacteristics(kind:ClimbingKind,values:readonly {key:CharacteristicKey}[]):void{
  for(const {key} of values)if(!climbingCharacteristicAppliesTo(key,kind))
    throw new ZodError([{code:'custom',path:['characteristics',key],message:`${key} does not apply to ${kind}`}]);
}
