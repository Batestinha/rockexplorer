// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from './common.js';
export const ContainerBoundaryColorSchema=z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex color, such as #F4511E')
  .transform(value=>value.toUpperCase());

export const ContainerBoundaryColorsSchema=z.object({
  REGION:ContainerBoundaryColorSchema,AREA:ContainerBoundaryColorSchema,SECTOR:ContainerBoundaryColorSchema,
}).strict();

export const RockdevMapAppearanceV1Schema=z.object({
  schemaVersion:z.literal(1),revision:z.number().int().positive().safe(),containerColors:ContainerBoundaryColorsSchema,
  updatedAt:IsoDateTimeSchema,updatedBy:UuidSchema.nullable(),
}).strict();

export const RockdevMapAppearanceUpdateV1Schema=z.object({
  expectedRevision:z.number().int().positive().safe(),mutationId:UuidSchema,containerColors:ContainerBoundaryColorsSchema,
}).strict();
