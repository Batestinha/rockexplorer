// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from "zod";
import { Sha256Schema } from "./common.js";
/** Artifacts are resolved underneath the worker's managed data root, never as caller paths. */
export const DiscoveryArtifactKeySchema = z.string().min(1).max(400)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/u)
  .refine(value => value.split("/").every(part => part !== "" && part !== "." && part !== ".."), "artifact key contains an unsafe segment");

export const DiscoveryArtifactSchema = z.object({
  key: DiscoveryArtifactKeySchema, sha256: Sha256Schema,
  byteSize: z.number().int().positive().max(2 * 1024 ** 3),
  mediaType: z.string().min(1).max(100),
}).strict();

export type DiscoveryArtifact = z.infer<typeof DiscoveryArtifactSchema>;

export const DiscoveryModalitySchema = z.enum(["LIDAR", "VISUAL"]);

export const DiscoveryResourceUsageSchema=z.object({wallSeconds:z.number().nonnegative(),peakRssMiB:z.number().nonnegative(),cpuThreads:z.literal(1)}).strict();
