// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { IsoDateTimeSchema } from './common.js';
import { RockdevGeoJsonAreaSchema } from './rockdev-map.js';
export const DiscoveryStageSchema=z.enum(['AWAITING_DATA','DOWNLOADING','VALIDATING','PREPARING','QUEUED','SCANNING','WAITING_PUBLICATION','PUBLISHING','READY','PARTIAL','SCANNED','SKIPPED','NO_COVERAGE']);

export const DiscoveryWorkCountsSchema=z.object({total:z.number().int().nonnegative(),queued:z.number().int().nonnegative(),
  running:z.number().int().nonnegative(),completed:z.number().int().nonnegative(),retrying:z.number().int().nonnegative(),skipped:z.number().int().nonnegative().default(0),unavailable:z.number().int().nonnegative().default(0)}).strict();

export const DiscoverySourceCoverageSchema=z.object({
  measuredAreaSquareMetres:z.number().nonnegative(),
  validAreaSquareMetres:z.number().nonnegative().nullable(),
  processedAreaSquareMetres:z.number().nonnegative().nullable(),
  sourceRevisions:z.array(z.string().regex(/^[a-f0-9]{64}$/u)).max(32),sourcesTruncated:z.boolean(),
}).strict();

export const DiscoveryScanCoveragePropertiesSchema=z.object({id:z.string().min(1).max(160),stage:DiscoveryStageSchema,
  awaitingData:z.boolean().default(false),
  publications:z.object({lidar:z.object({pending:z.number().int().nonnegative(),running:z.number().int().nonnegative()}),imagery:z.object({pending:z.number().int().nonnegative(),running:z.number().int().nonnegative()})}).default({lidar:{pending:0,running:0},imagery:{pending:0,running:0}}),
  paused:z.boolean(),retrying:z.number().int().nonnegative(),needsAttention:z.number().int().nonnegative(),
  updating:z.boolean(),areas:z.number().int().nonnegative(),scans:DiscoveryWorkCountsSchema,
  lidar:DiscoveryWorkCountsSchema,imagery:DiscoveryWorkCountsSchema,
  lastCompletedAt:IsoDateTimeSchema.nullable(),retryAt:IsoDateTimeSchema.nullable(),failureCode:z.string().max(128).nullable(),
  center:z.tuple([z.number(),z.number()]),cellAreaSquareMetres:z.number().positive(),
  sourceCoverage:z.object({lidar:DiscoverySourceCoverageSchema,imagery:DiscoverySourceCoverageSchema}).strict(),
}).strict();

export const DiscoveryScanCoverageV7Schema=z.object({schemaVersion:z.literal(7),contract:z.literal('topomare.rockdev.discovery-coverage.v7'),
  generatedAt:IsoDateTimeSchema,cellSizeMetres:z.number().positive(),aggregated:z.boolean(),
  summaryScope:z.literal('VISIBLE_CELLS'),
  summary:DiscoveryScanCoveragePropertiesSchema.nullable(),
  features:z.array(z.object({type:z.literal('Feature'),id:z.string(),geometry:RockdevGeoJsonAreaSchema,
    properties:DiscoveryScanCoveragePropertiesSchema}).strict()).max(500),
}).strict();

const DiscoveryRevisionCoveragePropertiesSchema=DiscoveryScanCoveragePropertiesSchema.extend({
  stage:z.union([DiscoveryStageSchema,z.literal('NOT_SCANNED')]),
});

export const DiscoveryScanCoverageV8Schema=DiscoveryScanCoverageV7Schema.extend({
  schemaVersion:z.literal(8),contract:z.literal('topomare.rockdev.discovery-coverage.v8'),
  scannerRevision:z.string().regex(/^[a-z0-9:_-]{1,100}$/u).nullable(),
  summary:DiscoveryRevisionCoveragePropertiesSchema.nullable(),
  features:z.array(z.object({type:z.literal('Feature'),id:z.string(),geometry:RockdevGeoJsonAreaSchema,
    properties:DiscoveryRevisionCoveragePropertiesSchema}).strict()).max(500),
});

// Immutable downloaded packs retain v7; live readers negotiate revision-aware v8.
export const DiscoveryScanCoverageSchema=z.discriminatedUnion('schemaVersion',[DiscoveryScanCoverageV7Schema,DiscoveryScanCoverageV8Schema]);

export type DiscoveryScanCoverage=z.infer<typeof DiscoveryScanCoverageSchema>;
