// The detector interface. A detector declares what it needs from a dataset and what it produces; whether a dataset
// qualifies is decided from those declarations alone, the same way in every region.
import {z} from 'zod';
import {DatasetCapabilitySchema,type DatasetCapability,type DatasetEdition} from './dataset-catalogue.js';

export const DETECTOR_CONTRACT='topomare.geography.detectors.v1' as const;
export const DetectorOutputSchema=z.enum(['BOULDER_CANDIDATES','CLIFF_CANDIDATES','ROCKFALL_AREAS','SEARCH_AREAS','CONTEXT_ASSESSMENT','IMPORTED_EVIDENCE','HUMAN_EVIDENCE']);
export const DetectorDefinitionSchema=z.object({
  contract:z.literal(DETECTOR_CONTRACT),key:z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/u),version:z.string().min(1).max(40),
  title:z.string().min(1).max(120),
  /** The dataset must offer every capability of at least one of these sets. An empty list needs no dataset. */
  requires:z.array(z.array(DatasetCapabilitySchema).min(1).max(4)).max(6),
  /** Minimum input quality: the coarsest ground resolution this detector can use. Null where resolution has no meaning. */
  maximumResolutionMetres:z.number().positive().nullable(),
  /** Whether it works cell by cell on the regional grid, or once on a whole edition. */
  extent:z.enum(['CELL','EDITION','NONE']),
  outputs:z.array(DetectorOutputSchema).min(1).max(4),
  resources:z.object({typicalCellSeconds:z.number().positive().max(86_400),memoryMegabytes:z.number().int().min(64).max(65_536),
    scratchMegabytesPerCell:z.number().nonnegative().max(1_000_000)}).strict(),
  /** The model a detector runs with, when it has one; deterministic terrain algorithms have none. */
  model:z.object({family:z.string().max(80),version:z.string().max(80)}).strict().nullable(),
}).strict();
export type DetectorDefinition=z.infer<typeof DetectorDefinitionSchema>;

const define=(definition:Omit<DetectorDefinition,'contract'>):DetectorDefinition=>DetectorDefinitionSchema.parse({contract:DETECTOR_CONTRACT,...definition});
/** The detectors and importers this release provides. Automated image detection is retired and is not among them. */
export const DETECTORS:readonly DetectorDefinition[]=[
  define({key:'lidar-objects',version:'1',title:'LiDAR object detection',requires:[['POINT_CLOUD','GROUND_CLASSIFICATION']],maximumResolutionMetres:1,extent:'CELL',
    outputs:['BOULDER_CANDIDATES'],resources:{typicalCellSeconds:45,memoryMegabytes:2048,scratchMegabytesPerCell:64},model:null}),
  define({key:'elevation-escarpments',version:'1',title:'Elevation analysis',requires:[['ELEVATION'],['POINT_CLOUD','GROUND_CLASSIFICATION']],maximumResolutionMetres:10,extent:'CELL',
    outputs:['CLIFF_CANDIDATES'],resources:{typicalCellSeconds:6,memoryMegabytes:512,scratchMegabytesPerCell:8},model:null}),
  define({key:'terrain-morphology',version:'1',title:'Terrain morphology',requires:[['ELEVATION'],['POINT_CLOUD','GROUND_CLASSIFICATION']],maximumResolutionMetres:2,extent:'CELL',
    outputs:['ROCKFALL_AREAS','BOULDER_CANDIDATES'],resources:{typicalCellSeconds:12,memoryMegabytes:1024,scratchMegabytesPerCell:16},model:null}),
  define({key:'exposed-rock',version:'1',title:'Exposed-rock analysis',requires:[['ELEVATION'],['POINT_CLOUD']],maximumResolutionMetres:5,extent:'CELL',
    outputs:['SEARCH_AREAS'],resources:{typicalCellSeconds:8,memoryMegabytes:512,scratchMegabytesPerCell:8},model:null}),
  define({key:'geology-interpretation',version:'1',title:'Geology interpretation',requires:[['GEOLOGY_UNITS']],maximumResolutionMetres:null,extent:'EDITION',
    outputs:['CONTEXT_ASSESSMENT'],resources:{typicalCellSeconds:1,memoryMegabytes:256,scratchMegabytesPerCell:0},model:null}),
  define({key:'feature-import',version:'1',title:'Geographic feature import',requires:[['POINT_FEATURES'],['LINE_FEATURES'],['AREA_FEATURES'],['LEAD_IMPORT']],maximumResolutionMetres:null,extent:'EDITION',
    outputs:['IMPORTED_EVIDENCE'],resources:{typicalCellSeconds:1,memoryMegabytes:256,scratchMegabytesPerCell:0},model:null}),
  define({key:'manual-reports',version:'1',title:'Manual reporting',requires:[],maximumResolutionMetres:null,extent:'NONE',
    outputs:['HUMAN_EVIDENCE'],resources:{typicalCellSeconds:1,memoryMegabytes:64,scratchMegabytesPerCell:0},model:null}),
];
export const detector=(key:string)=>DETECTORS.find(entry=>entry.key===key);

export type DetectorIneligibility='NOT_PROCESSABLE'|'MISSING_CAPABILITY'|'TOO_COARSE'|'UNKNOWN_RESOLUTION'|'NO_DATASET_NEEDED';
/**
 * Whether a detector may run on an edition, and if not, why. A coarse elevation model never qualifies for
 * fine-grained object detection because it also happens to be elevation: quality is part of the requirement.
 */
export function detectorEligibility(definition:DetectorDefinition,edition:{capabilities:readonly DatasetCapability[];processing:DatasetEdition['processing'];
  declaration:{resolutionMetres:number|null}}):{eligible:boolean;reason?:DetectorIneligibility}{
  if(!definition.requires.length)return {eligible:false,reason:'NO_DATASET_NEEDED'};
  if(!edition.processing.eligible)return {eligible:false,reason:'NOT_PROCESSABLE'};
  if(!definition.requires.some(set=>set.every(capability=>edition.capabilities.includes(capability))))return {eligible:false,reason:'MISSING_CAPABILITY'};
  if(definition.maximumResolutionMetres!==null){
    if(edition.declaration.resolutionMetres===null)return {eligible:false,reason:'UNKNOWN_RESOLUTION'};
    if(edition.declaration.resolutionMetres>definition.maximumResolutionMetres)return {eligible:false,reason:'TOO_COARSE'};
  }
  return {eligible:true};
}
