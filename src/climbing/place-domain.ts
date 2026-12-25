import {z} from 'zod';

/** Physical destinations, distinct from climbs, organisational containers and discovery leads. */
export const ClimbingPlaceKindSchema=z.enum(['BOULDER','CLIFF','CLIMBING_FACILITY']);
export type ClimbingPlaceKind=z.infer<typeof ClimbingPlaceKindSchema>;
export const isClimbingPlaceKind=(kind:string):kind is ClimbingPlaceKind=>ClimbingPlaceKindSchema.options.some(value=>value===kind);
export const ClimbingPlaceStageSchema=z.enum(['SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED','ARCHIVED']);
export const OpportunityScopeSchema=z.enum(['AREA','DIRECT']);
export const ConsumptionOutcomeSchema=z.enum(['SUCCEEDED','BUSTED']);
export const SearchTargetSchema=z.enum(['BOULDER','CLIFF']);
export const OpportunityKindSchema=z.enum(['BOULDER','CLIMBING_FEATURE','POTENTIAL_CLIFF','SCOUTING_AREA','CLIFF_TO_APRON']);
export function opportunityDefinition(kind:z.infer<typeof OpportunityKindSchema>){
  return kind==='POTENTIAL_CLIFF'?{scope:'DIRECT' as const,target:'CLIFF' as const}:
    kind==='BOULDER'||kind==='CLIMBING_FEATURE'?{scope:'DIRECT' as const,target:'BOULDER' as const}:
      {scope:'AREA' as const,target:'BOULDER' as const};
}
const Identity=z.string().min(1).max(512);
export const SuccessfulConsumptionSchema=z.object({outcome:z.literal('SUCCEEDED'),placeId:Identity,placeKind:SearchTargetSchema,
  placeIds:z.array(Identity).min(1).max(101).optional(),placeRevision:z.number().int().nonnegative().safe(),mutationId:Identity,consumedAt:z.string().datetime({offset:true})}).strict();
const When=z.string().datetime({offset:true});
// Ground a person drew as searched. Smaller bounds than a record footprint: a search area keeps many of them.
const SearchedRing=z.array(z.tuple([z.number().finite().min(-180).max(180),z.number().finite().min(-90).max(90)])).min(4).max(1000).refine(ring=>{
  const first=ring[0]!,last=ring[ring.length-1]!;return first[0]===last[0]&&first[1]===last[1];
},'A polygon ring must be closed');
export const SearchedGeometrySchema=z.union([
  z.object({type:z.literal('Polygon'),coordinates:z.array(SearchedRing).min(1).max(16)}).strict(),
  z.object({type:z.literal('MultiPolygon'),coordinates:z.array(z.array(SearchedRing).min(1).max(16)).min(1).max(32)}).strict()]);
export type SearchedGeometry=z.infer<typeof SearchedGeometrySchema>;
/** Ground explicitly recorded as searched: who, when, and at which revision of the area. `whole` means the entire
 * area as its boundary then stood and carries no geometry of its own. */
export const SearchedPatchSchema=z.object({id:Identity,whole:z.boolean(),geometry:SearchedGeometrySchema.nullable(),actorId:Identity,
  searchedAt:When,recordedAt:When,mutationId:Identity,revision:z.number().int().nonnegative().safe()}).strict()
  .refine(patch=>patch.whole===(patch.geometry===null),'A searched patch is either the whole area or a drawn geometry');
export type SearchedPatch=z.infer<typeof SearchedPatchSchema>;
export const SearchAreaDiscoverySchema=z.object({placeId:Identity,placeKind:SearchTargetSchema,placeRevision:z.number().int().nonnegative().safe(),
  mutationId:Identity,discoveredAt:When}).strict();
export const SEARCH_AREA_LIMITS={patches:400,vertices:40_000,discoveries:5000} as const;
/** Progressive exploration (2.17.0). A find inside the area is recorded and the area stays open; completing and busting
 * are explicit. `revision` counts explorations: reopening a closed area starts the next one and keeps what closed the
 * last, word for word, under `reopened`. */
export const SearchAreaExplorationSchema=z.object({revision:z.number().int().positive().safe(),
  discoveries:z.array(SearchAreaDiscoverySchema).max(SEARCH_AREA_LIMITS.discoveries),
  searched:z.array(SearchedPatchSchema).max(SEARCH_AREA_LIMITS.patches),
  completion:z.object({mutationId:Identity,actorId:Identity,completedAt:When}).strict().optional(),
  reopened:z.array(z.object({basis:z.enum(['FIRST_FIND_MIGRATION','EXPLICIT']),mutationId:Identity,reopenedAt:When,
    consumption:SuccessfulConsumptionSchema.optional(),
    completion:z.object({mutationId:Identity,actorId:Identity,completedAt:When}).strict().optional()}).strict()).max(50).optional()}).strict();
export type SearchAreaExploration=z.infer<typeof SearchAreaExplorationSchema>;
export const SearchAreaDetailsSchema=z.object({target:SearchTargetSchema,
  consumption:z.union([SuccessfulConsumptionSchema,z.object({outcome:z.literal('BUSTED'),mutationId:Identity,consumedAt:z.string().datetime({offset:true})}).strict()]).optional(),
  exploration:SearchAreaExplorationSchema.optional()}).strict();
/** There is no Busted state for a climbing place. Historical busted records archive instead. */
export const allowedPlaceStages=(kind:string)=>kind==='SEARCH_AREA'?['DEVELOPMENT_STARTED','BUSTED'] as const:ClimbingPlaceStageSchema.options;
