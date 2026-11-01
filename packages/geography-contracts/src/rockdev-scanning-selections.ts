// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { IsoDateTimeSchema, NonEmptyIdentifierSchema, Sha256Schema, UuidSchema } from './common.js';
const SourceKeySchema=NonEmptyIdentifierSchema.refine(value=>value.length<=120,'Source keys have at most 120 characters');

const FeatureKeySchema=z.string().trim().min(1).max(500);

// Source geometry is not a hand-drawn map shape. Detailed administrative
// boundaries may exceed the drawing editor's 20,000-vertex ring limit. HTTP
// and snapshot byte budgets remain independent resource bounds.
const SourcePositionSchema=z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]);

const SourceRingSchema=z.array(SourcePositionSchema).min(4).max(2_000_000)
  .refine(ring=>ring[0]![0]===ring.at(-1)![0]&&ring[0]![1]===ring.at(-1)![1],'Source rings must be closed');

const SourcePolygonSchema=z.array(SourceRingSchema).min(1);

export const ScanningSourceGeometrySchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('Point'),coordinates:SourcePositionSchema}).strict(),
  z.object({type:z.literal('Polygon'),coordinates:SourcePolygonSchema}).strict(),
  z.object({type:z.literal('MultiPolygon'),coordinates:z.array(SourcePolygonSchema).min(1)}).strict(),
]);

const SourcePageSchema=z.object({url:z.string().url().max(4000),sha256:Sha256Schema,byteSize:z.number().int().nonnegative()}).strict();

export const ScanningSourceAcquisitionSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('HTTP'),pages:z.array(SourcePageSchema).min(1).max(10_000),metadata:z.record(z.unknown()).optional()}).strict(),
  z.object({kind:z.literal('FILE'),name:z.string().min(1).max(500),byteSize:z.number().int().nonnegative(),sha256:Sha256Schema}).strict(),
]);

/**
 * Adapter keys are capabilities installed by an ingestion worker, not a list
 * of Portuguese datasets. A deployment may register any structured-file or
 * live-service adapter without changing this contract.
 */
export const ScanningSourceAdapterSchema=z.object({
  key:SourceKeySchema,
  kind:z.enum(['STRUCTURED_FILE','LIVE_SERVICE']),
  config:z.record(z.unknown()).default({}),
}).strict();

export const ScanningSourcePackageSchema=z.object({
  id:UuidSchema,key:SourceKeySchema,label:z.string().trim().min(1).max(200),
  adapter:ScanningSourceAdapterSchema,refreshDays:z.number().int().min(1).max(3650),enabled:z.boolean(),
  revision:z.number().int().positive(),activeSnapshotId:UuidSchema.nullable(),
  lastCompleteAt:IsoDateTimeSchema.nullable(),nextRefreshAt:IsoDateTimeSchema.nullable(),
  refreshState:z.enum(['CURRENT','DUE','PENDING','FAILED','NEVER']),
  pendingSnapshotId:UuidSchema.nullable(),
}).strict();

export const ScanningSourceImportFeatureSchema=z.object({
  id:FeatureKeySchema,name:z.string().trim().min(1).max(500),geometry:ScanningSourceGeometrySchema,
  properties:z.record(z.unknown()).default({}),
}).strict();

export const ScanningSourceRefreshCompleteRequestSchema=z.object({
  requestId:UuidSchema,snapshotId:UuidSchema,sourceVersion:z.string().trim().min(1).max(500).nullable().default(null),
  acquiredAt:IsoDateTimeSchema,sha256:Sha256Schema,features:z.array(ScanningSourceImportFeatureSchema),
  acquisition:ScanningSourceAcquisitionSchema,claimToken:UuidSchema.optional(),
  staged:z.object({featureCount:z.number().int().nonnegative(),normalizedSha256:Sha256Schema}).strict().optional(),
}).strict().refine(value=>new Set(value.features.map(feature=>feature.id)).size===value.features.length,'Feature IDs must be unique within a snapshot')
  .refine(value=>!value.staged||(!!value.claimToken&&!value.features.length),'Staged completion requires a worker claim and no inline features');

export type ScanningSourcePackage=z.infer<typeof ScanningSourcePackageSchema>;
