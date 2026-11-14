import {z} from 'zod';

/** Physical destinations, distinct from climbs, organisational containers and discovery leads. */
export const ClimbingPlaceKindSchema=z.enum(['BOULDER','CLIFF','CLIMBING_FACILITY']);
export type ClimbingPlaceKind=z.infer<typeof ClimbingPlaceKindSchema>;
export const isClimbingPlaceKind=(kind:string):kind is ClimbingPlaceKind=>ClimbingPlaceKindSchema.options.some(value=>value===kind);
export const ClimbingPlaceStageSchema=z.enum(['POTENTIAL_UNVISITED','SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED','ARCHIVED']);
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
export const SearchAreaDetailsSchema=z.object({target:SearchTargetSchema,
  consumption:z.union([SuccessfulConsumptionSchema,z.object({outcome:z.literal('BUSTED'),mutationId:Identity,consumedAt:z.string().datetime({offset:true})}).strict()]).optional()}).strict();
/** There is no Busted state for a climbing place. Historical busted records archive instead. */
export const allowedPlaceStages=(kind:string)=>kind==='SEARCH_AREA'?['POTENTIAL_UNVISITED','BUSTED'] as const:ClimbingPlaceStageSchema.options;
