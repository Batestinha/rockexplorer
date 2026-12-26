import {z} from 'zod';
import {SearchTargetSchema,SearchedGeometrySchema} from './place-domain.js';
import {RecordIdSchema,RevisionSchema,PointSchema,FootprintSchema,DevelopmentStageSchema,type ClimbingRecord} from './model.js';

const Basis={id:RecordIdSchema,expectedRevision:RevisionSchema};
/** Small semantic commands keep a saved request independent of later reads.
 * The owner combines them with the checked revision inside its transaction. */
export const PositionCommandSchema=z.object({...Basis,operation:z.literal('POSITION'),position:PointSchema,
  horizontalUncertaintyMetres:z.number().finite().nonnegative().max(20_000_000).nullable(),
  method:z.enum(['MANUAL','GPS','MERGIN']),observedAt:z.string().datetime({offset:true}).nullable()}).strict();
export const StageCommandSchema=z.object({...Basis,operation:z.literal('STAGE'),stage:DevelopmentStageSchema,
  observedAt:z.string().datetime({offset:true}).nullable()}).strict();
export const GeometryCommandSchema=z.object({...Basis,operation:z.literal('GEOMETRY'),
  point:PointSchema.nullable(),footprint:FootprintSchema.nullable()}).strict();
export const ReparentCommandSchema=z.object({...Basis,operation:z.literal('REPARENT'),parentId:RecordIdSchema.nullable(),
  expectedParentRevision:RevisionSchema.nullable(),membership:z.enum(['AUTOMATIC','EXPLICIT'])}).strict();
export const SearchAreaRadiusSchema=z.number().int().min(5).max(500);
export const RadiusCommandSchema=z.object({...Basis,operation:z.literal('SEARCH_AREA_RADIUS'),radiusMetres:SearchAreaRadiusSchema}).strict();
const PatchId=z.string().uuid(),SearchedAt=z.string().datetime({offset:true}).nullable();
/** Explicit steps of exploring a search area (2.17.0): ground recorded as searched, completion, reopening. A find is
 * never one of them: the owner records discoveries itself when a place is created inside the area. */
export const ExplorationCommandSchema=z.object({...Basis,operation:z.literal('SEARCH_AREA_EXPLORATION'),action:z.discriminatedUnion('type',[
  z.object({type:z.literal('SEARCHED'),patchId:PatchId,geometry:SearchedGeometrySchema,searchedAt:SearchedAt}).strict(),
  z.object({type:z.literal('SEARCHED_WHOLE'),patchId:PatchId,searchedAt:SearchedAt}).strict(),
  z.object({type:z.literal('WITHDRAW_SEARCHED'),patchId:PatchId}).strict(),
  z.object({type:z.literal('COMPLETE')}).strict(),z.object({type:z.literal('REOPEN')}).strict()])}).strict();
export const CreatePlaceCommandSchema=z.object({operation:z.literal('CREATE_PLACE'),id:RecordIdSchema,
  kind:z.enum(['BOULDER','SEARCH_AREA']),name:z.string().trim().min(1).max(240),description:z.string().max(100_000),
  parentId:RecordIdSchema.nullable(),expectedParentRevision:RevisionSchema.nullable(),position:PointSchema.nullable(),
  horizontalUncertaintyMetres:z.number().finite().nonnegative().max(20_000_000).nullable(),
  method:z.enum(['MANUAL','GPS','MERGIN']),observedAt:z.string().datetime({offset:true}).nullable(),
  radiusMetres:SearchAreaRadiusSchema.nullable(),searchTarget:SearchTargetSchema.optional()}).strict();
export function placeCreationRecord(raw:z.infer<typeof CreatePlaceCommandSchema>):ClimbingRecord{
  const input=CreatePlaceCommandSchema.parse(raw);
  if(input.kind==='SEARCH_AREA'&&(!input.position||input.radiusMetres===null)||input.kind!=='SEARCH_AREA'&&input.radiusMetres!==null||
    !input.position&&input.horizontalUncertaintyMetres!==null||(input.parentId===null)!==(input.expectedParentRevision===null))
    throw new z.ZodError([{code:'custom',path:[],message:'Invalid place creation geometry or parent basis'}]);
  return {id:input.id,revision:1,kind:input.kind,name:input.name,description:input.description,parentId:input.parentId,
    visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,...(input.kind==='SEARCH_AREA'?{searchArea:{target:input.searchTarget??'BOULDER'}}:{}),
    spatial:{point:input.position,footprint:null,horizontalUncertaintyMetres:input.horizontalUncertaintyMetres,
      precision:input.horizontalUncertaintyMetres===null?'UNKNOWN':input.horizontalUncertaintyMetres<=10?'PRECISE':'APPROXIMATE',evidenceIds:[],
      ...(input.position?{measurement:{method:input.method,observedAt:input.observedAt}}:{})},
    sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
}
export const PlaceCommandSchema=z.discriminatedUnion('operation',[
  PositionCommandSchema,StageCommandSchema,GeometryCommandSchema,ReparentCommandSchema,RadiusCommandSchema,ExplorationCommandSchema,
]);
export type PlaceCommand=z.infer<typeof PlaceCommandSchema>;
