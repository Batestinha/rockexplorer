// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from "zod";
import { GeoJsonPointSchema, IsoDateTimeSchema, Sha256Schema } from "./common.js";
export const GeographicTerritorySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/u);

export const GeographicBoundsSchema = z.object({
  west: z.coerce.number().min(-180).max(180), south: z.coerce.number().min(-90).max(90),
  east: z.coerce.number().min(-180).max(180), north: z.coerce.number().min(-90).max(90),
}).strict().refine(b => b.west < b.east && b.south < b.north, "Invalid geographic extent");

export const GeographicSearchSnapshotSchema = z.object({
  snapshotId: z.string().min(1).max(255), sourceUrl: z.string().url().max(2048),
  sourceSha256: Sha256Schema, snapshotAt: IsoDateTimeSchema,
  license: z.string().min(1).max(240), attribution: z.string().min(1).max(500),
  territories: z.array(GeographicTerritorySchema).min(1).max(1000).refine(items => new Set(items).size === items.length, "Geographic territories must be unique"),
}).strict();

export type GeographicSearchSnapshot = z.infer<typeof GeographicSearchSnapshotSchema>;

export const GeographicSearchEntrySchema = z.object({
  origin: z.literal("GEOGRAPHIC"), featureId: z.string().min(1).max(255), name: z.string().min(1).max(240),
  aliases: z.array(z.string().min(1).max(240)).max(32), category: z.string().min(1).max(80),
  locality: z.string().min(1).max(240).nullable(), localityRelation: z.enum(["WITHIN", "NEAR", "UNKNOWN"]),
  territory: GeographicTerritorySchema, location: GeoJsonPointSchema,
  bounds: GeographicBoundsSchema.nullable(), sourceSnapshotId: z.string().min(1).max(255),
  importance: z.number().min(0).max(1),
}).strict();

export type GeographicSearchEntry = z.infer<typeof GeographicSearchEntrySchema>;

export const GeographicOfflineRequestSchema = GeographicBoundsSchema.refine(b =>
  (b.east - b.west) * (b.north - b.south) * 12392 * Math.cos((b.north + b.south) * Math.PI / 360) <= 500,
"Choose a geographic search extent no larger than 500 square kilometres");

export const GeographicOfflineRegionSchema = z.object({
  schemaVersion: z.literal(5), contract: z.literal("topomare.rockdev.geographic-search-pack.v5"),
  snapshot: GeographicSearchSnapshotSchema, bounds: GeographicOfflineRequestSchema,
  entries: z.array(GeographicSearchEntrySchema).max(50_000),
}).strict().superRefine((region, ctx) => {
  if (new Set(region.entries.map(entry => entry.featureId)).size !== region.entries.length ||
      region.entries.some(entry => entry.sourceSnapshotId !== region.snapshot.snapshotId)) {
    ctx.addIssue({ code: "custom", message: "Geographic pack contains duplicate or foreign source entries" });
  }
});
