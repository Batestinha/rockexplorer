import {z} from 'zod';

/** Source qualifications stay with each observation. Unknown measurements and
 * dates are omitted; a guide's estimate is never a live conditions forecast. */
export const ObservationBasisSchema=z.object({
  text:z.string().trim().min(1).max(4000),
  sourceId:z.string().min(1).max(512).optional(),
  evidenceIds:z.array(z.string().min(1).max(512)).max(64).optional(),
  observedAt:z.string().datetime({offset:true}).optional(),
  sourceDate:z.string().trim().min(1).max(240).optional(),
}).strict();
const observations=<T extends z.ZodTypeAny>(schema:T)=>z.object({observations:z.array(schema).min(1).max(32)}).strict();
const types=<T extends [string,...string[]]>(values:T)=>z.array(z.enum(values)).min(1).max(values.length)
  .refine(value=>new Set(value).size===value.length,'Each stated type occurs once').optional();
export const DryingTimeValueSchema=observations(ObservationBasisSchema.extend({
  minimumHours:z.number().finite().nonnegative().max(8760).optional(),
  maximumHours:z.number().finite().nonnegative().max(8760).optional(),
  conditions:z.string().trim().min(1).max(2000).optional(),
}).strict().refine(v=>v.minimumHours===undefined||v.maximumHours===undefined||v.minimumHours<=v.maximumHours,
  'The minimum drying estimate cannot exceed the maximum'));
export const WetSensitiveValueSchema=observations(ObservationBasisSchema.extend({
  sensitive:z.boolean().optional(),
}).strict());
export const WallAngleValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['SLAB','VERTICAL','OVERHANG','ROOF']),
}).strict());
export const HoldTypesValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['CRIMP','EDGE','SLOPER','POCKET','JUG','PINCH','CRACK','HUECO']),
}).strict());
export const MovementStyleValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['COMPRESSION','DYNAMIC','POWERFUL','TECHNICAL','BALANCE','ENDURANCE','MANTLE','LAYBACK','JAMMING']),
}).strict());
export const MorphoValueSchema=observations(ObservationBasisSchema);
export const RockStabilityValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['SOLID','FRIABLE','LOOSE','FRAGILE']),
}).strict());
export const SeaExposureValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['WAVES','SWELL','SEA_SPRAY','CALM_SEA_REQUIRED']),
}).strict());
export const SunExposureValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['MORNING_SUN','AFTERNOON_SUN','ALL_DAY_SUN','SHADE','MIXED']),
}).strict());
export const WindExposureValueSchema=observations(ObservationBasisSchema.extend({
  types:types(['EXPOSED','SHELTERED','WIND_CORRIDOR']),
  direction:z.string().trim().min(1).max(240).optional(),
}).strict());
export const SeasonalSuitabilityValueSchema=observations(ObservationBasisSchema.extend({
  months:z.array(z.number().int().min(1).max(12)).min(1).max(12)
    .refine(v=>new Set(v).size===v.length,'Each month occurs once').optional(),
}).strict());
export const StartPositionValueSchema=observations(ObservationBasisSchema.extend({
  position:z.enum(['SIT','CROUCH','STAND','HANG','LYING']).optional(),
  holds:z.string().trim().min(1).max(2000).optional(),
  relatedClimbId:z.string().min(1).max(512).optional(),
}).strict());
export const FinishRuleValueSchema=observations(ObservationBasisSchema.extend({
  kind:z.enum(['TOP_OUT','DROP_OFF','MATCH','JOIN_CLIMB','ELIMINATE']).optional(),
  relatedClimbId:z.string().min(1).max(512).optional(),
}).strict());

const value=<K extends string,T extends z.ZodTypeAny>(key:K,schema:T)=>z.object({key:z.literal(key),valueSchemaVersion:z.literal(1),value:schema}).strict();
export const ADDITIONAL_CHARACTERISTIC_SCHEMAS=[
  value('DRYING_TIME',DryingTimeValueSchema),value('WET_SENSITIVE',WetSensitiveValueSchema),
  value('WALL_ANGLE',WallAngleValueSchema),value('HOLD_TYPES',HoldTypesValueSchema),
  value('MOVEMENT_STYLE',MovementStyleValueSchema),value('MORPHO',MorphoValueSchema),
  value('ROCK_STABILITY',RockStabilityValueSchema),value('SEA_EXPOSURE',SeaExposureValueSchema),
  value('SUN_EXPOSURE',SunExposureValueSchema),value('WIND_EXPOSURE',WindExposureValueSchema),
  value('SEASONAL_SUITABILITY',SeasonalSuitabilityValueSchema),value('START_POSITION',StartPositionValueSchema),
  value('FINISH_RULE',FinishRuleValueSchema),
] as const;
export const AdditionalCharacteristicSchema=z.discriminatedUnion('key',ADDITIONAL_CHARACTERISTIC_SCHEMAS);
export type AdditionalCharacteristic=z.infer<typeof AdditionalCharacteristicSchema>;
export const AdditionalCharacteristicKeySchema=z.enum(['DRYING_TIME','WET_SENSITIVE','WALL_ANGLE','HOLD_TYPES','MOVEMENT_STYLE',
  'MORPHO','ROCK_STABILITY','SEA_EXPOSURE','SUN_EXPOSURE','WIND_EXPOSURE','SEASONAL_SUITABILITY','START_POSITION','FINISH_RULE']);
export const ADDITIONAL_CHARACTERISTIC_SUBJECTS={
  DRYING_TIME:['AREA','SECTOR','BOULDER','CLIFF'],WET_SENSITIVE:['AREA','SECTOR','BOULDER','CLIFF'],
  WALL_ANGLE:['AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'],
  HOLD_TYPES:['AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'],
  MOVEMENT_STYLE:['AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'],MORPHO:['PROBLEM','ROUTE','PITCH'],
  ROCK_STABILITY:['AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH'],
  SEA_EXPOSURE:['AREA','SECTOR','BOULDER','CLIFF','PROBLEM','ROUTE','PITCH','PARKING','APPROACH','PATH_SEGMENT'],
  SUN_EXPOSURE:['AREA','SECTOR','BOULDER','CLIFF'],WIND_EXPOSURE:['AREA','SECTOR','BOULDER','CLIFF'],
  SEASONAL_SUITABILITY:['AREA','SECTOR','BOULDER','CLIFF'],START_POSITION:['PROBLEM'],FINISH_RULE:['PROBLEM'],
} as const;
const definition=<K extends keyof typeof ADDITIONAL_CHARACTERISTIC_SUBJECTS>(key:K,label:string,description:string)=>({key,valueSchemaVersions:[1],appliesTo:ADDITIONAL_CHARACTERISTIC_SUBJECTS[key],
  propagation:'DIRECT_ONLY',valueMode:'AUTHORED',presentation:{label,description}} as const);
export const ADDITIONAL_CHARACTERISTIC_DEFINITIONS={
  DRYING_TIME:definition('DRYING_TIME','Drying time','Source drying estimates, with their conditions and ranges.'),
  WET_SENSITIVE:definition('WET_SENSITIVE','Wet sensitivity','Susceptibility of the rock to damage when wet.'),
  WALL_ANGLE:definition('WALL_ANGLE','Wall angle','Stated slab, vertical, overhanging or roof climbing.'),
  HOLD_TYPES:definition('HOLD_TYPES','Hold types','The holds described by the source or observer.'),
  MOVEMENT_STYLE:definition('MOVEMENT_STYLE','Movement style','The movements and climbing style described by the source or observer.'),
  MORPHO:definition('MORPHO','Morpho','Stated dependence on reach or body proportions; no inferred height threshold.'),
  ROCK_STABILITY:definition('ROCK_STABILITY','Rock stability','Qualified observations of solid, loose, fragile or friable rock.'),
  SEA_EXPOSURE:definition('SEA_EXPOSURE','Sea exposure','Wave, swell and spray exposure, separate from tide dependency.'),
  SUN_EXPOSURE:definition('SUN_EXPOSURE','Sun exposure','Sun and shade with the source time and seasonal qualifications.'),
  WIND_EXPOSURE:definition('WIND_EXPOSURE','Wind exposure','Exposure or shelter, including stated wind direction.'),
  SEASONAL_SUITABILITY:definition('SEASONAL_SUITABILITY','Seasonal suitability','Source recommendations for the time of year and conditions.'),
  START_POSITION:definition('START_POSITION','Start','Starting position, holds and related problems.'),
  FINISH_RULE:definition('FINISH_RULE','Finish','Finish instructions and related problems.'),
} as const;
