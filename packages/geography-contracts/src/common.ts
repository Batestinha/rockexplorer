// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from "zod";
export const UuidSchema = z.string().uuid();

export const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u, "expected lowercase SHA-256 hex");

export const NonEmptyIdentifierSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u, "invalid stable identifier");

export const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const GeoJsonPointSchema = z
  .object({
    type: z.literal("Point"),
    coordinates: z.tuple([
      z.number().min(-180).max(180),
      z.number().min(-90).max(90),
    ]),
  })
  .strict();
