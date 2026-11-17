import { z } from "zod";
import {ADDITIONAL_CHARACTERISTIC_SCHEMAS,ADDITIONAL_CHARACTERISTIC_DEFINITIONS,AdditionalCharacteristicKeySchema} from './characteristic-details.js';
const UuidSchema = z.string().uuid();
const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const CHARACTERISTIC_REGISTRY_CONTRACT =
  "topomare.characteristics.registry.v1" as const;
export const CHARACTERISTIC_REGISTRY_VERSION = 3 as const;
export const CHARACTERISTIC_REGISTRY_SHA256 =
  "fcebdfb6110eaad6298e208b7bfa1e11c6bd1ea523f55c5275060ea9795ba54f" as const;

export const CharacteristicKeySchema = z.enum([
  "LANDING",
  "HIGHBALL",
  "TIDE_DEPENDENT",
  "APPROACH_DISTANCE",
  "APPROACH_STEEPNESS",
  "APPROACH_SAFETY",
  "SIT_START",
  "TRAVERSE",
  "QUALITY",
  "ROCK_TYPE",
  ...AdditionalCharacteristicKeySchema.options,
]);
export type CharacteristicKey = z.infer<typeof CharacteristicKeySchema>;

export const CharacteristicStarsSchema = z.union([z.literal(1),z.literal(2),z.literal(3)]);
export type CharacteristicStars = z.infer<typeof CharacteristicStarsSchema>;

const PositiveMeasurementSchema = z.number().finite().positive().max(100_000);
const StarValueSchema = z.object({ stars: CharacteristicStarsSchema }).strict();

export const LandingCharacteristicValueV1Schema = StarValueSchema;
export const HighballCharacteristicValueV1Schema = z.object({
  heightMetres: z.number().finite().positive().max(100).optional(),
}).strict();
export const TideDependentCharacteristicValueV1Schema = z.object({
  maximumUsableHeightMetres: z.number().finite().positive().max(20).optional(),
  referenceStation: z.string().trim().min(1).max(240).optional(),
  datum: z.literal("CHART_DATUM").optional(),
}).strict().superRefine((value, context) => {
  const measured = value.maximumUsableHeightMetres !== undefined;
  if (measured !== (value.referenceStation !== undefined) || measured !== (value.datum !== undefined)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "a tide height requires one named reference station and chart datum",
    });
  }
});
export const ApproachDistanceCharacteristicValueV1Schema = z.object({
  stars: CharacteristicStarsSchema,
  distanceMetres: PositiveMeasurementSchema,
}).strict();
export const ApproachSteepnessCharacteristicValueV1Schema = StarValueSchema;
export const ApproachSafetyCharacteristicValueV1Schema = StarValueSchema;
/** A guide's printed note after a problem's name ("CS", "(trav)"): a property of the climb, not part of its name. */
export const SitStartCharacteristicValueV1Schema = z.object({}).strict();
export const TraverseCharacteristicValueV1Schema = z.object({}).strict();
/** A climb's quality as its source or author rates it: stars on the scale they use.
 * A guide's printed 0 is a rating (no stars), not a missing value. The scale's top is
 * recorded only where it is known; it is never assumed from the count. */
export const QualityCharacteristicValueV1Schema = z.object({
  stars: z.number().finite().min(0).max(10),
  outOf: z.number().int().min(1).max(10).optional(),
}).strict().refine(value => value.outOf === undefined || value.stars <= value.outOf,
  { message: "a rating cannot exceed the top of its scale" });
/** The rock a climb is on: the source's or author's words, and the shared rock-type
 * taxonomy leaves those words name exactly (src/map/rock-types.ts). */
export const RockTypeCharacteristicValueV1Schema = z.object({
  printed: z.string().trim().max(240).optional(),
  rockTypeIds: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u)).max(8)
    .refine(ids => new Set(ids).size === ids.length, "each rock type is listed once").optional(),
}).strict().refine(value => Boolean(value.printed) || Boolean(value.rockTypeIds?.length),
  { message: "a rock type names the rock in words or by taxonomy" });

const Versioned = { valueSchemaVersion: z.literal(1) } as const;
export const CharacteristicMutationValueSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal("LANDING"), ...Versioned, value: LandingCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("HIGHBALL"), ...Versioned, value: HighballCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("TIDE_DEPENDENT"), ...Versioned, value: TideDependentCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("APPROACH_STEEPNESS"), ...Versioned, value: ApproachSteepnessCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("APPROACH_SAFETY"), ...Versioned, value: ApproachSafetyCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("SIT_START"), ...Versioned, value: SitStartCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("TRAVERSE"), ...Versioned, value: TraverseCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("QUALITY"), ...Versioned, value: QualityCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("ROCK_TYPE"), ...Versioned, value: RockTypeCharacteristicValueV1Schema }).strict(),
  ...ADDITIONAL_CHARACTERISTIC_SCHEMAS,
]);
export type CharacteristicMutationValue = z.infer<typeof CharacteristicMutationValueSchema>;
export function characteristicReferences(record:{characteristics?:readonly CharacteristicMutationValue[]|undefined}):string[]{
  return (record.characteristics??[]).flatMap(value=>value.key==='START_POSITION'||value.key==='FINISH_RULE'
    ?value.value.observations.flatMap(observation=>observation.relatedClimbId?[observation.relatedClimbId]:[]):[]);
}

export const CharacteristicSubjectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("PLACE"), subjectId: UuidSchema,
    placeKind: z.enum(["REGION", "AREA", "SECTOR", "BOULDER", "SEARCH_AREA"]) }).strict(),
  z.object({ kind: z.literal("PROBLEM"), subjectId: UuidSchema }).strict(),
  z.object({ kind: z.literal("APPROACH_ROUTE"), subjectId: UuidSchema }).strict(),
]);
export type CharacteristicSubject = z.infer<typeof CharacteristicSubjectSchema>;

const CharacteristicSourceSubjectSchema = z.object({
  kind: z.enum(["PLACE", "PROBLEM", "APPROACH_ROUTE"]),
  subjectId: UuidSchema,
}).strict();
const ReadMetadata = {
  valueSchemaVersion: z.literal(1),
  resolution: z.enum(["DIRECT", "INHERITED", "DERIVED"]),
  sourceSubject: CharacteristicSourceSubjectSchema,
  observedAt: IsoDateTimeSchema.optional(),
} as const;
export const CharacteristicReadValueSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal("LANDING"), ...ReadMetadata, value: LandingCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("HIGHBALL"), ...ReadMetadata, value: HighballCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("TIDE_DEPENDENT"), ...ReadMetadata, value: TideDependentCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("APPROACH_DISTANCE"), ...ReadMetadata, resolution: z.literal("DERIVED"),
    value: ApproachDistanceCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("APPROACH_STEEPNESS"), ...ReadMetadata, value: ApproachSteepnessCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("APPROACH_SAFETY"), ...ReadMetadata, value: ApproachSafetyCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("SIT_START"), ...ReadMetadata, value: SitStartCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("TRAVERSE"), ...ReadMetadata, value: TraverseCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("QUALITY"), ...ReadMetadata, value: QualityCharacteristicValueV1Schema }).strict(),
  z.object({ key: z.literal("ROCK_TYPE"), ...ReadMetadata, value: RockTypeCharacteristicValueV1Schema }).strict(),
  ...ADDITIONAL_CHARACTERISTIC_SCHEMAS.map(schema=>schema.extend({...ReadMetadata,resolution:z.literal('DIRECT')})),
]);
export type CharacteristicReadValue = z.infer<typeof CharacteristicReadValueSchema>;
/** Canonical viewer values retain direct/derived resolution without requiring a
 * historical UUID subject. Both clients use this same display boundary. */
export const ClimbingCatalogCharacteristicSchema=z.discriminatedUnion('key',[
  z.object({key:z.literal('APPROACH_DISTANCE'),valueSchemaVersion:z.literal(1),resolution:z.literal('DERIVED'),value:ApproachDistanceCharacteristicValueV1Schema}).strict(),
  ...CharacteristicMutationValueSchema.options.map(schema=>schema.extend({resolution:z.literal('DIRECT')})),
]);


export const CharacteristicPatchSchema = z.object({
  mutationId: UuidSchema,
  expectedRevision: z.number().int().positive().safe(),
  observedAt: IsoDateTimeSchema,
  upsert: z.array(CharacteristicMutationValueSchema).max(32),
  remove: z.array(CharacteristicKeySchema.exclude(["APPROACH_DISTANCE"])).max(32),
}).strict().superRefine((patch, context) => {
  const upserts = patch.upsert.map(item => item.key);
  if (new Set(upserts).size !== upserts.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["upsert"], message: "upsert keys must be unique" });
  }
  if (new Set(patch.remove).size !== patch.remove.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["remove"], message: "remove keys must be unique" });
  }
  if (upserts.some(key => patch.remove.includes(key))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "a key cannot be upserted and removed together" });
  }
  if (upserts.length + patch.remove.length === 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "characteristic patch cannot be empty" });
  }
});
export type CharacteristicPatch = z.infer<typeof CharacteristicPatchSchema>;

export const CharacteristicPatchResponseSchema = z.object({
  subject: CharacteristicSubjectSchema,
  resultingRevision: z.number().int().positive().safe(),
  characteristics: z.array(CharacteristicReadValueSchema).max(32),
  stale: z.array(CharacteristicReadValueSchema).max(32).default([]),
  replayed: z.boolean(),
}).strict();
export type CharacteristicPatchResponse = z.infer<typeof CharacteristicPatchResponseSchema>;

const AcceptedStarsSchema = z.array(CharacteristicStarsSchema).min(1).max(3).refine(
  stars => new Set(stars).size === stars.length,
  "accepted stars must be unique",
);
export const CharacteristicFilterSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal("LANDING"), acceptedStars: AcceptedStarsSchema.optional() }).strict(),
  z.object({ key: z.literal("HIGHBALL"), minimumKnownHeightMetres: PositiveMeasurementSchema.optional() }).strict(),
  z.object({ key: z.literal("TIDE_DEPENDENT"), usableAtHeightMetres: z.number().finite().nonnegative().max(20).optional() }).strict(),
  z.object({ key: z.literal("APPROACH_DISTANCE"), acceptedStars: AcceptedStarsSchema.optional() }).strict(),
  z.object({ key: z.literal("APPROACH_STEEPNESS"), acceptedStars: AcceptedStarsSchema.optional() }).strict(),
  z.object({ key: z.literal("APPROACH_SAFETY"), acceptedStars: AcceptedStarsSchema.optional() }).strict(),
  z.object({ key: z.literal("SIT_START") }).strict(),
  z.object({ key: z.literal("TRAVERSE") }).strict(),
  z.object({ key: z.literal("QUALITY"), minimumStars: z.number().int().min(0).max(10).optional() }).strict(),
  z.object({ key: z.literal("ROCK_TYPE") }).strict(),
  ...ADDITIONAL_CHARACTERISTIC_SCHEMAS.map(schema=>schema.pick({key:true})),
]);
export type CharacteristicFilter = z.infer<typeof CharacteristicFilterSchema>;

export const CharacteristicFilterListSchema=z.array(CharacteristicFilterSchema).max(16).superRefine((filters,context)=>{
  const keys=filters.map(filter=>filter.key);
  if(new Set(keys).size!==keys.length)context.addIssue({code:z.ZodIssueCode.custom,message:"characteristic filter keys must be unique"});
});
export type CharacteristicFilterList=z.infer<typeof CharacteristicFilterListSchema>;

function parseFilterQuery(value:unknown):unknown{
  if(value===undefined||value===null||value==="")return [];
  if(typeof value!=="string")return value;
  try{return JSON.parse(value) as unknown;}catch{return value;}
}
export const CharacteristicFilterQuerySchema=z.preprocess(parseFilterQuery,CharacteristicFilterListSchema);
export const PlaceCharacteristicFilterSchema = z.object({
  key: z.literal("TIDE_DEPENDENT"),
  usableAtHeightMetres: z.number().finite().nonnegative().max(20).optional(),
}).strict();
export const PlaceCharacteristicFilterListSchema = z.array(PlaceCharacteristicFilterSchema).max(1);
export type PlaceCharacteristicFilter = z.infer<typeof PlaceCharacteristicFilterSchema>;
export const PlaceCharacteristicFilterQuerySchema = z.preprocess(
  parseFilterQuery,
  PlaceCharacteristicFilterListSchema,
);

export const CharacteristicPropagationSchema = z.enum(["DIRECT_ONLY", "NEAREST_ANCESTOR"]);
export type CharacteristicPropagation = z.infer<typeof CharacteristicPropagationSchema>;

const LEGACY_CHARACTERISTIC_DEFINITIONS = {
  LANDING: { key:"LANDING",valueSchemaVersions:[1],appliesTo:["PROBLEM"],propagation:"DIRECT_ONLY",valueMode:"AUTHORED",
    presentation:{label:"Landing",description:"Landing quality; 3 stars is best.",starLabels:["Poor","Adequate","Good"]},
    scale:{minimum:1,maximum:3,unit:"STAR",direction:"HIGHER_IS_BETTER"}},
  HIGHBALL: { key:"HIGHBALL",valueSchemaVersions:[1],appliesTo:["PROBLEM"],propagation:"DIRECT_ONLY",valueMode:"AUTHORED",
    presentation:{label:"Highball",description:"A highball problem, optionally with a known positive height in metres."}},
  TIDE_DEPENDENT: { key:"TIDE_DEPENDENT",valueSchemaVersions:[1],appliesTo:["PROBLEM","AREA","SECTOR","BOULDER"],
    propagation:"DIRECT_ONLY",valueMode:"AUTHORED",presentation:{label:"Tide dependent",
      description:"Usability depends on tide; a measured limit names its reference station and chart datum."}},
  APPROACH_DISTANCE: { key:"APPROACH_DISTANCE",valueSchemaVersions:[1],appliesTo:["APPROACH_ROUTE"],propagation:"DIRECT_ONLY",
    valueMode:"DERIVED",presentation:{label:"Approach distance",description:"Derived from route length; 3 stars is shortest.",
      starLabels:["Long","Moderate","Short"]},scale:{minimum:1,maximum:3,unit:"STAR",direction:"HIGHER_IS_BETTER"}},
  APPROACH_STEEPNESS: { key:"APPROACH_STEEPNESS",valueSchemaVersions:[1],appliesTo:["APPROACH_ROUTE"],
    propagation:"DIRECT_ONLY",valueMode:"AUTHORED",presentation:{label:"Approach steepness",
      description:"Overall walking-gradient rating; 3 stars is gentlest.",starLabels:["Steep","Moderate","Gentle"]},
    scale:{minimum:1,maximum:3,unit:"STAR",direction:"HIGHER_IS_BETTER"}},
  APPROACH_SAFETY: { key:"APPROACH_SAFETY",valueSchemaVersions:[1],appliesTo:["APPROACH_ROUTE"],propagation:"DIRECT_ONLY",
    valueMode:"AUTHORED",presentation:{label:"Approach safety",description:"Overall approach safety rating; 3 stars is safest.",
      starLabels:["Hazardous","Mixed","Secure"]},scale:{minimum:1,maximum:3,unit:"STAR",direction:"HIGHER_IS_BETTER"}},
  SIT_START: { key:"SIT_START",valueSchemaVersions:[1],appliesTo:["PROBLEM"],propagation:"DIRECT_ONLY",valueMode:"AUTHORED",
    presentation:{label:"Sit start",description:"The problem starts sitting (a guide's \"CS\", começa sentado)."}},
  TRAVERSE: { key:"TRAVERSE",valueSchemaVersions:[1],appliesTo:["PROBLEM"],propagation:"DIRECT_ONLY",valueMode:"AUTHORED",
    presentation:{label:"Traverse",description:"The problem traverses the boulder (a guide's \"trav\")."}},
  QUALITY: { key:"QUALITY",valueSchemaVersions:[1],appliesTo:["PROBLEM"],propagation:"DIRECT_ONLY",valueMode:"AUTHORED",
    presentation:{label:"Quality",description:"How good the climb is, in stars on its source's or author's scale; the top of the scale is shown when known."}},
  ROCK_TYPE: { key:"ROCK_TYPE",valueSchemaVersions:[1],appliesTo:["PROBLEM"],propagation:"DIRECT_ONLY",valueMode:"AUTHORED",
    presentation:{label:"Rock type",description:"The rock the climb is on, in its source's or author's words and the shared rock types they name."}},
} as const;

export const CHARACTERISTIC_DEFINITIONS={...LEGACY_CHARACTERISTIC_DEFINITIONS,...ADDITIONAL_CHARACTERISTIC_DEFINITIONS} as const;

export const CHARACTERISTIC_REGISTRY_DOCUMENT = {
  contract: CHARACTERISTIC_REGISTRY_CONTRACT,
  version: CHARACTERISTIC_REGISTRY_VERSION,
  definitions: LEGACY_CHARACTERISTIC_DEFINITIONS,
} as const;

export function characteristicAppliesTo(key: CharacteristicKey, subject: CharacteristicSubject): boolean {
  const candidate = subject.kind === "PLACE" ? subject.placeKind : subject.kind;
  return (CHARACTERISTIC_DEFINITIONS[key].appliesTo as readonly string[]).includes(candidate);
}

export function assertCharacteristicPatchApplies(patch: CharacteristicPatch, subject: CharacteristicSubject): void {
  for (const key of [...patch.upsert.map(item => item.key), ...patch.remove]) {
    if (!characteristicAppliesTo(key, subject)) throw new Error(`${key} does not apply to ${subject.kind}`);
  }
}

export function approachDistanceCharacteristic(distanceMetres: number): z.infer<typeof ApproachDistanceCharacteristicValueV1Schema> {
  const parsed = PositiveMeasurementSchema.parse(distanceMetres);
  return {
    distanceMetres: parsed,
    stars: parsed <= 500 ? 3 : parsed <= 2_000 ? 2 : 1,
  };
}

export function matchesCharacteristicFilters(
  characteristics: readonly CharacteristicReadValue[],
  filters: readonly CharacteristicFilter[],
): boolean {
  const byKey = new Map(characteristics.map(value => [value.key, value]));
  return filters.every(filter => {
    const candidate = byKey.get(filter.key);
    if (!candidate) return false;
    if ("acceptedStars" in filter && filter.acceptedStars) {
      // Accepted stars filter the 3-star ratings; a climb's quality has its own minimum-stars filter.
      return candidate.key !== "QUALITY" && "stars" in candidate.value && filter.acceptedStars.includes(candidate.value.stars);
    }
    if (filter.key === "HIGHBALL" && filter.minimumKnownHeightMetres !== undefined) {
      return candidate.key === "HIGHBALL" && candidate.value.heightMetres !== undefined &&
        candidate.value.heightMetres >= filter.minimumKnownHeightMetres;
    }
    if (filter.key === "QUALITY" && filter.minimumStars !== undefined) {
      return candidate.key === "QUALITY" && candidate.value.stars >= filter.minimumStars;
    }
    if (filter.key === "TIDE_DEPENDENT" && filter.usableAtHeightMetres !== undefined) {
      return candidate.key === "TIDE_DEPENDENT" && candidate.value.maximumUsableHeightMetres !== undefined &&
        candidate.value.maximumUsableHeightMetres >= filter.usableAtHeightMetres;
    }
    return true;
  });
}
