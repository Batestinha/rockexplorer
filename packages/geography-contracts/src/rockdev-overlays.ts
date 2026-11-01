// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { IsoDateTimeSchema, Sha256Schema, UuidSchema } from './common.js';
import { RockdevGeoJsonAreaSchema } from './rockdev-map.js';
export const OverlayObjectRefSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('SOURCE'),sourceId:UuidSchema,snapshotId:UuidSchema,featureId:z.string().min(1).max(500)}).strict(),
  z.object({kind:z.literal('GEOLOGY'),releaseId:UuidSchema,collectionId:z.string().min(1).max(120),
    featureId:z.string().min(1).max(200),componentId:Sha256Schema}).strict(),
]);

export type OverlayObjectRef=z.infer<typeof OverlayObjectRefSchema>;

export const OverlayLayerSchema=z.object({
  id:UuidSchema,key:z.string(),title:z.string(),group:z.enum(['CONSERVATION','FORESTRY','PLANNING','CUSTOM']),
  color:z.string().regex(/^#[0-9a-f]{6}$/i),snapshotId:UuidSchema.nullable(),
  status:z.enum(['READY','STALE','PENDING','UNAVAILABLE','RIGHTS_REVIEW']),failure:z.string().nullable(),
  selectable:z.boolean(),sourceUrl:z.string().url().nullable(),metadataUrl:z.string().url().nullable(),
  attribution:z.string(),license:z.string(),acquiredAt:IsoDateTimeSchema.nullable(),sourceDate:z.string().nullable(),
  featureCount:z.number().int().nonnegative(),tiles:z.string().nullable(),
}).strict();

export type OverlayLayer=z.infer<typeof OverlayLayerSchema>;

export const OverlayCatalogSchema=z.object({schemaVersion:z.literal(1),layers:z.array(OverlayLayerSchema).max(200)}).strict();

export const OverlayFeatureSchema=z.object({
  ref:OverlayObjectRefSchema,name:z.string(),layerTitle:z.string(),designation:z.string().nullable(),
  selectable:z.boolean(),bounds:z.tuple([z.number(),z.number(),z.number(),z.number()]),
  acquiredAt:IsoDateTimeSchema,sourceUrl:z.string().url().nullable(),properties:z.record(z.unknown()),
}).strict();

export type OverlayFeature=z.infer<typeof OverlayFeatureSchema>;

export const OverlayFeatureListSchema=z.object({schemaVersion:z.literal(1),items:z.array(OverlayFeatureSchema),
  nextCursor:z.string().nullable(),truncated:z.boolean()}).strict();

export const OverlayObjectDetailSchema=OverlayFeatureSchema.extend({
  geometry:RockdevGeoJsonAreaSchema.nullable(),geometrySha256:Sha256Schema,
}).strict();

export type OverlayObjectDetail=z.infer<typeof OverlayObjectDetailSchema>;

export const OverlayIdentifyRequestSchema=z.object({
  coordinate:z.tuple([z.number().min(-180).max(180),z.number().min(-85).max(85)]),
  layers:z.array(z.object({sourceId:UuidSchema,snapshotId:UuidSchema}).strict()).max(200),
  geologyRevision:z.string().regex(/^[0-9]{1,18}$/).optional(),
  pointToleranceMetres:z.number().min(0).max(2000).default(20),
}).strict();

export interface IcnfOverlayDefinition {
  key:string;title:string;group:OverlayLayer['group'];color:string;url:string;metadataUrl:string;
  idProperty:string;nameProperty:string;selectable:boolean;publicationAllowed:boolean;
  license:string;sourceDate:string|null;
  queryMode?:'ALL_FEATURES';
}

/** Reviewed membership of the fused map overlay. PROF planning layers remain
 * independent sources. No water-only layer (such as anchorage areas) is included.
 * Wetland and mixed coastal protected-area datasets retain their land coverage. */
export const ICNF_FUSION_SOURCE_KEYS=[
  'icnf.rnap','icnf.natura-habitats','icnf.natura-birds','icnf.ramsar',
  'icnf.biosphere','icnf.biosphere-zones','icnf.geoparks','icnf.biogenetic',
  'icnf.refloa-rf','icnf.refloa-aicnf','icnf.peap-points','icnf.peap-support',
  'icnf.peap-interventions','icnf.peap-protection','icnf.zif',
] as const;

/** Receipt applies only to these names, never to future unreviewed features. */
export const UNESCO_GEOPARK_REVIEW={
  checkedAt:'2026-10-12',url:'https://www.unesco.org/en/iggp/list',
  names:['Naturtejo da Meseta Meridional','Arouca','Terras de Cavaleiros','Estrela','Geoparque Oeste','Algarvensis'],
} as const;
