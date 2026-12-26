// The geographic dataset catalogue: what a region's geographical sources are, what was found inside them, and the
// immutable editions that processing is bound to. One contract for every country; a region is configuration.
import {z} from 'zod';
import {IsoDateTimeSchema,Sha256Schema,UuidSchema} from './common.js';
import {GeographyAreaSchema} from './geography.js';
import {CoordinateSystemSchema,LINEAR_UNITS,resolveCoordinateSystem,type CoordinateSystem,type LinearUnit} from './coordinate-systems.js';
import {ProcessingGridSchema} from './processing-grid.js';

export const DATASET_CATALOGUE_CONTRACT='topomare.geography.dataset-catalogue.v1' as const;
const Key=z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/u);
const Text=(max:number)=>z.string().trim().min(1).max(max);
const SystemId=z.string().regex(/^(EPSG:[0-9]{4,6}|REGION:[A-Za-z0-9][A-Za-z0-9._-]{0,79})$/u);
const Bbox=z.tuple([z.number().finite(),z.number().finite(),z.number().finite(),z.number().finite()]);

export const DatasetKindSchema=z.enum(['POINT_CLOUD','ELEVATION','IMAGERY','GEOLOGY','FEATURES','LEADS']);
export type DatasetKind=z.infer<typeof DatasetKindSchema>;
export const DatasetFormatSchema=z.enum(['LAS','LAZ','COPC','GEOTIFF','COG','ASCII_GRID','XYZ','WMTS','GEOPACKAGE','SHAPEFILE','GEOJSON','WFS',
  'KML','OSM_PBF','CSV','GPX','PROVIDER']);
export type DatasetFormat=z.infer<typeof DatasetFormatSchema>;
/** Which formats can carry which kind of dataset. A provider interface can carry any of them. */
export const DATASET_FORMATS:Record<DatasetKind,readonly DatasetFormat[]>={
  POINT_CLOUD:['LAS','LAZ','COPC','PROVIDER'],ELEVATION:['GEOTIFF','COG','ASCII_GRID','PROVIDER'],
  IMAGERY:['GEOTIFF','COG','XYZ','WMTS','PROVIDER'],GEOLOGY:['GEOPACKAGE','SHAPEFILE','GEOJSON','WFS','PROVIDER'],
  FEATURES:['GEOJSON','KML','GEOPACKAGE','OSM_PBF','PROVIDER'],LEADS:['CSV','GPX','GEOJSON','PROVIDER'],
};
export const REMOTE_FORMATS:readonly DatasetFormat[]=['XYZ','WMTS','WFS','COG'];

/** Where a dataset comes from. Paths are relative to a mount the administrator configured; they never leave it. */
export const DatasetAccessSchema=z.discriminatedUnion('type',[
  z.object({type:z.literal('UPLOAD'),uploadId:UuidSchema}).strict(),
  z.object({type:z.literal('MOUNT'),mountId:Key,path:z.string().min(1).max(1000).regex(/^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\u0000-\u001f\\]+$/u,'A path inside the mount')}).strict(),
  z.object({type:z.literal('REMOTE'),url:z.string().url().max(2000).regex(/^https:\/\//u,'Remote sources use HTTPS'),layer:z.string().max(240).optional()}).strict(),
  z.object({type:z.literal('PROVIDER'),provider:Key,version:Text(120),configuration:z.record(z.unknown()).default({})}).strict(),
]);
export type DatasetAccess=z.infer<typeof DatasetAccessSchema>;

/** What an edition can be used for. Detectors declare which of these they need. */
export const DatasetCapabilitySchema=z.enum(['POINT_CLOUD','GROUND_CLASSIFICATION','ELEVATION','IMAGERY','GEOLOGY_UNITS',
  'POINT_FEATURES','LINE_FEATURES','AREA_FEATURES','LEAD_IMPORT']);
export type DatasetCapability=z.infer<typeof DatasetCapabilitySchema>;

export const VerticalReferenceSchema=z.object({unit:z.enum(['metre','foot','us-survey-foot','UNKNOWN']),
  datum:z.string().max(120).nullable(),system:SystemId.nullable().default(null)}).strict();

const Field=z.object({name:Text(120),type:z.enum(['TEXT','INTEGER','REAL','BOOLEAN','DATE','GEOMETRY','OTHER']),
  samples:z.array(z.string().max(200)).max(8).default([]),distinct:z.number().int().nonnegative().nullable().default(null)}).strict();
const Warning=z.object({code:z.enum(['UNKNOWN_CRS','UNRESOLVED_CRS','NO_VERTICAL_UNIT','NO_NODATA','MIXED_GEOMETRY','MULTIPART_GEOMETRY',
  'INVALID_GEOMETRY','OUTSIDE_REGION','PARTLY_OUTSIDE_REGION','CROSSES_ANTIMERIDIAN','COMPRESSED_POINTS','TRUNCATED_SAMPLE','EMPTY',
  'NOT_CLOUD_OPTIMISED','COARSE_RESOLUTION','UNCLASSIFIED_POINTS','MISSING_COORDINATES','UNSUPPORTED_VERSION']),detail:z.string().max(400)}).strict();
/** What the service found when it looked at a source, before anyone decides what it means. */
export const DatasetInspectionSchema=z.object({
  schemaVersion:z.literal(1),contract:z.literal(DATASET_CATALOGUE_CONTRACT),format:DatasetFormatSchema,
  byteSize:z.number().int().nonnegative().safe().nullable(),files:z.array(z.object({name:Text(400),byteSize:z.number().int().nonnegative().safe()}).strict()).max(64),
  crs:z.object({declared:SystemId.nullable(),origin:z.enum(['FILE','SIDECAR','FORMAT_STANDARD','SERVICE','NONE']),resolved:z.boolean(),
    description:z.string().max(2000).nullable()}).strict(),
  vertical:VerticalReferenceSchema.nullable(),
  /** In the source's own coordinates and, when its system is resolved, in longitude and latitude. */
  extent:z.object({native:Bbox.nullable(),geographic:Bbox.nullable()}).strict(),
  structure:z.object({
    layers:z.array(z.object({name:Text(240),geometry:z.array(z.enum(['POINT','LINE','AREA','NONE'])).max(4),features:z.number().int().nonnegative().safe().nullable(),
      fields:z.array(Field).max(200)}).strict()).max(200).default([]),
    raster:z.object({width:z.number().int().positive(),height:z.number().int().positive(),bands:z.number().int().positive().max(1024),
      sampleType:z.string().max(40),tiled:z.boolean(),overviews:z.number().int().nonnegative(),noData:z.number().nullable(),
      pixelSize:z.tuple([z.number().positive(),z.number().positive()]).nullable()}).strict().nullable().default(null),
    points:z.object({count:z.number().int().nonnegative().safe(),version:z.string().max(20),pointFormat:z.number().int().min(0).max(255),compressed:z.boolean(),
      copc:z.boolean(),classes:z.array(z.object({code:z.number().int().min(0).max(255),count:z.number().int().nonnegative().safe()}).strict()).max(256),
      classesSampled:z.boolean(),densityPerSquareMetre:z.number().nonnegative().nullable()}).strict().nullable().default(null),
    tiles:z.object({template:z.string().max(2000),minZoom:z.number().int().min(0).max(30),maxZoom:z.number().int().min(0).max(30),
      tileMatrixSets:z.array(z.string().max(120)).max(40),formats:z.array(z.string().max(80)).max(20)}).strict().nullable().default(null),
  }).strict(),
  metadata:z.record(z.string().max(2000)).default({}),
  warnings:z.array(Warning).max(40),
}).strict();
export type DatasetInspection=z.infer<typeof DatasetInspectionSchema>;

/** What a source feature is taken to be. Unmapped features are kept as context and are never evidence for a lead. */
export const FeatureClassSchema=z.enum(['BOULDER','CLIFF','ROCK_OUTCROP','SCREE','CAVE','QUARRY','ROCK_AREA','GEOLOGY_UNIT','BARRIER','ACCESS','CONTEXT']);
const Rule=z.object({field:Text(120),equals:z.array(z.string().max(200)).min(1).max(200).optional(),matches:z.string().max(200).optional(),
  class:FeatureClassSchema,suitability:z.enum(['FAVOURABLE','NEUTRAL','UNFAVOURABLE','UNKNOWN']).optional()}).strict()
  .refine(rule=>(rule.equals===undefined)!==(rule.matches===undefined),'A rule tests either exact values or a pattern');
/** How the source's own fields and codes map onto the catalogue. */
export const DatasetMappingSchema=z.object({
  layer:z.string().max(240).nullable().default(null),
  fields:z.object({id:z.string().max(120).nullable().default(null),name:z.string().max(120).nullable().default(null),
    longitude:z.string().max(120).nullable().default(null),latitude:z.string().max(120).nullable().default(null),
    elevation:z.string().max(120).nullable().default(null),observedAt:z.string().max(120).nullable().default(null)}).strict().default({}),
  rules:z.array(Rule).max(200).default([]),defaultClass:FeatureClassSchema.default('CONTEXT'),
  /** LAS classification codes that mean ground, and codes to ignore (noise, water, overlap). */
  points:z.object({ground:z.array(z.number().int().min(0).max(255)).max(32).default([2]),
    ignore:z.array(z.number().int().min(0).max(255)).max(64).default([7,18])}).strict().default({}),
  /** A raster band (1-based) and an optional scale and offset to turn stored values into the declared vertical unit. */
  raster:z.object({band:z.number().int().min(1).max(1024).default(1),scale:z.number().finite().default(1),offset:z.number().finite().default(0),
    noData:z.number().nullable().default(null)}).strict().default({}),
}).strict();
export type DatasetMapping=z.infer<typeof DatasetMappingSchema>;

export const DatasetRightsSchema=z.object({licence:Text(240),attribution:Text(2000),sourceUrl:z.string().url().max(2000).nullable().default(null),
  processingAllowed:z.boolean(),offlineAllowed:z.boolean(),redistributionAllowed:z.boolean()}).strict();
export type DatasetRights=z.infer<typeof DatasetRightsSchema>;

/** The administrator's confirmed reading of a source: the decisions steps 3, 4 and 6 of registration record. */
export const DatasetDeclarationSchema=z.object({
  key:Key,title:Text(240),kind:DatasetKindSchema,format:DatasetFormatSchema,access:DatasetAccessSchema,
  crs:SystemId.nullable(),vertical:VerticalReferenceSchema.nullable().default(null),
  /** Limits the dataset to part of what the source covers; null uses everything inside the region. */
  extent:GeographyAreaSchema.nullable().default(null),
  resolutionMetres:z.number().positive().max(100_000).nullable().default(null),
  acquired:z.object({from:z.string().regex(/^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$/u),to:z.string().regex(/^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$/u)}).strict().nullable().default(null),
  mapping:DatasetMappingSchema.default({}),rights:DatasetRightsSchema,
  detectors:z.array(Key).max(32).default([]),
}).strict().superRefine((dataset,context)=>{
  if(!DATASET_FORMATS[dataset.kind].includes(dataset.format))context.addIssue({code:'custom',path:['format'],message:'This format cannot carry this kind of dataset'});
  if((dataset.access.type==='PROVIDER')!==(dataset.format==='PROVIDER'))context.addIssue({code:'custom',path:['access'],message:'A provider dataset uses the provider interface'});
  if(dataset.access.type==='REMOTE'&&!REMOTE_FORMATS.includes(dataset.format))context.addIssue({code:'custom',path:['access'],message:'This format is installed from a file'});
  if((dataset.format==='XYZ'||dataset.format==='WMTS'||dataset.format==='WFS')&&dataset.access.type!=='REMOTE')context.addIssue({code:'custom',path:['access'],message:'A service is a remote source'});
});
export type DatasetDeclaration=z.infer<typeof DatasetDeclarationSchema>;

export const IneligibilitySchema=z.enum(['UNRESOLVED_CRS','UNKNOWN_VERTICAL_UNIT','PROCESSING_NOT_LICENSED','OUTSIDE_REGION','NO_RESOLUTION',
  'INVALID_CONTENT','VISUAL_ONLY']);
/**
 * An immutable edition: one exact state of one dataset. Jobs, receipts and evidence name an edition, so results can
 * always be traced to the bytes and decisions they came from, and a changed source is a new edition.
 */
export const DatasetEditionSchema=z.object({
  schemaVersion:z.literal(1),contract:z.literal(DATASET_CATALOGUE_CONTRACT),
  editionId:UuidSchema,datasetId:UuidSchema,regionId:Key,regionRevision:Text(120),sequence:z.number().int().positive(),
  declaration:DatasetDeclarationSchema,
  source:z.object({identity:Text(2000),version:z.string().max(240).nullable(),
    files:z.array(z.object({name:Text(400),byteSize:z.number().int().nonnegative().safe(),sha256:Sha256Schema}).strict()).max(100_000)}).strict(),
  /** SHA-256 of the canonical declaration and file list: two editions with the same hash are the same edition. */
  contentSha256:Sha256Schema,
  transformations:z.array(z.object({step:z.enum(['INSPECTED','REPROJECTED','UNITS_CONVERTED','CLIPPED','FIELDS_MAPPED','CLASSIFIED','VALIDATED','IMPORTED']),
    detail:z.string().max(1000),at:IsoDateTimeSchema}).strict()).max(64),
  coverage:GeographyAreaSchema.nullable(),capabilities:z.array(DatasetCapabilitySchema).max(16),
  features:z.number().int().nonnegative().safe().nullable(),
  processing:z.object({eligible:z.boolean(),reasons:z.array(IneligibilitySchema).max(8)}).strict(),
  createdAt:IsoDateTimeSchema,createdBy:UuidSchema,supersedes:UuidSchema.nullable(),
}).strict();
export type DatasetEdition=z.infer<typeof DatasetEditionSchema>;

const Provider=z.object({key:Key,title:Text(240),integration:Text(120),kind:DatasetKindSchema,configuration:z.record(z.unknown()).default({}),
  rights:DatasetRightsSchema}).strict();
const Detector=z.object({key:Key,enabled:z.boolean().default(true),settings:z.record(z.unknown()).default({}),
  limits:z.object({cellsPerDay:z.number().int().min(1).max(10_000_000).default(20_000),concurrent:z.number().int().min(1).max(64).default(1),
    maximumCellSeconds:z.number().int().min(1).max(86_400).default(900)}).strict().default({})}).strict();
/**
 * Everything that makes an installation serve one region: where it is, the coordinate systems and metric grid its
 * processing uses, the datasets and providers registered declaratively, and how its detectors are set.
 */
export const RegionalConfigurationSchema=z.object({
  schemaVersion:z.literal(1),contract:z.literal(DATASET_CATALOGUE_CONTRACT),
  id:Key,revision:Text(120),title:Text(240),countryCodes:z.array(z.string().regex(/^[A-Z]{2}$/u)).max(20).default([]),
  coverage:GeographyAreaSchema,
  /** Coordinate systems this region defines itself. Built-in systems need no entry. */
  coordinateSystems:z.array(CoordinateSystemSchema).max(40).default([]),
  grid:ProcessingGridSchema,
  transformation:z.object({unresolvedCoordinateSystems:z.literal('REJECT').default('REJECT'),
    vertical:z.object({datum:Text(120),unit:z.enum(['metre'])}).strict()}).strict(),
  providers:z.array(Provider).max(64).default([]),datasets:z.array(DatasetDeclarationSchema).max(500).default([]),
  detectors:z.array(Detector).max(32).default([]),
  attribution:z.array(z.object({title:Text(240),licence:Text(240),url:z.string().url().max(2000).nullable().default(null)}).strict()).max(64).default([]),
}).strict().superRefine((region,context)=>{
  for(const list of ['providers','datasets','detectors','coordinateSystems'] as const){
    const keys=region[list].map(entry=>'key' in entry?entry.key:entry.id);
    if(new Set(keys).size!==keys.length)context.addIssue({code:'custom',path:[list],message:'Identifiers must be unique'});
  }
  const grid=resolveCoordinateSystem(region.grid.crs,region.coordinateSystems);
  if(!grid)context.addIssue({code:'custom',path:['grid','crs'],message:'The grid uses an unknown coordinate system'});
  else if(grid.method==='GEOGRAPHIC'||grid.method==='WEB_MERCATOR')context.addIssue({code:'custom',path:['grid','crs'],message:'A processing grid needs a metric projected coordinate system'});
  for(const [index,system] of region.coordinateSystems.entries())
    if(system.id.startsWith('EPSG:')&&resolveCoordinateSystem(system.id)&&JSON.stringify(resolveCoordinateSystem(system.id))!==JSON.stringify(system))
      context.addIssue({code:'custom',path:['coordinateSystems',index],message:'A region cannot redefine a built-in coordinate system'});
  for(const [index,dataset] of region.datasets.entries()){
    if(dataset.access.type==='PROVIDER'&&!region.providers.some(provider=>provider.key===(dataset.access as {provider:string}).provider))
      context.addIssue({code:'custom',path:['datasets',index,'access'],message:'The dataset names a provider this region does not register'});
    for(const detector of dataset.detectors)if(!region.detectors.some(entry=>entry.key===detector))
      context.addIssue({code:'custom',path:['datasets',index,'detectors'],message:'The dataset names a detector this region does not configure'});
  }
});
export type RegionalConfiguration=z.infer<typeof RegionalConfigurationSchema>;

const linear=(unit:string):unit is LinearUnit=>unit in LINEAR_UNITS;
/** Metres per vertical unit, or undefined while the unit is unknown. */
export const verticalMetres=(unit:string|undefined|null)=>unit&&linear(unit)?LINEAR_UNITS[unit]:undefined;

/**
 * Whether a declared dataset may be processed, and every reason it may not. An unknown coordinate system or vertical
 * unit is never guessed: the dataset stays registered and visible, and is not processed until it is resolved.
 */
export function processingEligibility(dataset:DatasetDeclaration,systems:readonly CoordinateSystem[]=[]):{eligible:boolean;reasons:z.infer<typeof IneligibilitySchema>[]}{
  const reasons:z.infer<typeof IneligibilitySchema>[]=[];
  if(dataset.kind==='IMAGERY')reasons.push('VISUAL_ONLY');
  const service=dataset.format==='XYZ'||dataset.format==='WMTS';
  if(!service&&dataset.format!=='PROVIDER'&&(!dataset.crs||!resolveCoordinateSystem(dataset.crs,systems)))reasons.push('UNRESOLVED_CRS');
  if((dataset.kind==='ELEVATION'||dataset.kind==='POINT_CLOUD')&&dataset.format!=='PROVIDER'){
    if(verticalMetres(dataset.vertical?.unit)===undefined)reasons.push('UNKNOWN_VERTICAL_UNIT');
    if(dataset.resolutionMetres===null)reasons.push('NO_RESOLUTION');
  }
  if(!dataset.rights.processingAllowed)reasons.push('PROCESSING_NOT_LICENSED');
  return {eligible:reasons.length===0,reasons};
}

/** The capabilities a declared dataset offers, from its kind and what inspection found in it. */
export function datasetCapabilities(dataset:Pick<DatasetDeclaration,'kind'|'mapping'>,inspection?:Pick<DatasetInspection,'structure'>):DatasetCapability[]{
  const capabilities=new Set<DatasetCapability>();
  if(dataset.kind==='POINT_CLOUD'){
    capabilities.add('POINT_CLOUD');
    const classes=inspection?.structure.points?.classes??[];
    if(!inspection||classes.some(entry=>dataset.mapping.points.ground.includes(entry.code)&&entry.count>0))capabilities.add('GROUND_CLASSIFICATION');
  }
  if(dataset.kind==='ELEVATION')capabilities.add('ELEVATION');
  if(dataset.kind==='IMAGERY')capabilities.add('IMAGERY');
  if(dataset.kind==='GEOLOGY')capabilities.add('GEOLOGY_UNITS').add('AREA_FEATURES');
  if(dataset.kind==='LEADS')capabilities.add('LEAD_IMPORT').add('POINT_FEATURES');
  if(dataset.kind==='FEATURES'){
    const shapes=new Set((inspection?.structure.layers??[]).filter(layer=>!dataset.mapping.layer||layer.name===dataset.mapping.layer).flatMap(layer=>layer.geometry));
    if(!inspection||shapes.has('POINT'))capabilities.add('POINT_FEATURES');
    if(!inspection||shapes.has('LINE'))capabilities.add('LINE_FEATURES');
    if(!inspection||shapes.has('AREA'))capabilities.add('AREA_FEATURES');
  }
  return [...capabilities];
}

/** The first rule of a mapping that a source feature satisfies, if any. */
export function matchingRule(mapping:DatasetMapping,properties:Record<string,unknown>){
  for(const rule of mapping.rules){
    const raw=properties[rule.field];
    if(raw===undefined||raw===null)continue;
    const value=String(raw);
    let hit=false;
    if(rule.equals)hit=rule.equals.includes(value);
    else try{hit=new RegExp(rule.matches!,'iu').test(value);}catch{hit=false;}
    if(hit)return rule;
  }
  return undefined;
}
/** Which class a source feature takes under a mapping. The first matching rule decides. */
export function classifyFeature(mapping:DatasetMapping,properties:Record<string,unknown>):{class:z.infer<typeof FeatureClassSchema>;suitability?:string}{
  const rule=matchingRule(mapping,properties);
  return rule?{class:rule.class,...(rule.suitability?{suitability:rule.suitability}:{})}:{class:mapping.defaultClass};
}
