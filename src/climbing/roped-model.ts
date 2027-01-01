import {z} from 'zod';
import {PointSchema} from './source-common.js';
import {StatedGradeSchema} from './route-grades.js';

const Id=z.string().min(1).max(512).regex(/^[^\s\x00-\x1f\x7f]+$/u);
const Text=z.string().max(10000);
const Length=z.number().finite().positive().max(100000);
export const ProtectionStyleSchema=z.enum(['SPORT','TRAD','MIXED','UNKNOWN']);
export type ProtectionStyle=z.infer<typeof ProtectionStyleSchema>;
export const EquipmentObservationSchema=z.object({observedAt:z.string().datetime({offset:true}),note:Text}).strict();
export const BelaySchema=z.object({id:Id,name:z.string().max(240),description:Text,
  kind:z.enum(['BOLTED','GEAR','NATURAL','MIXED','UNKNOWN']),position:PointSchema.nullable(),
  observations:z.array(EquipmentObservationSchema).max(100)}).strict();
export const DescentStepSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('WALK'),directions:Text,segmentIds:z.array(Id).max(512),lengthMetres:Length.nullable()}).strict(),
  z.object({kind:z.literal('RAPPEL'),directions:Text,fromBelayId:Id.nullable(),toBelayId:Id.nullable(),lengthMetres:Length.nullable()}).strict(),
]);
export const RouteDescentSchema=z.object({id:Id,name:z.string().max(240),steps:z.array(DescentStepSchema).min(1).max(100)}).strict();
export const RopedClimbSchema=z.object({schemaVersion:z.literal(1),protectionStyle:ProtectionStyleSchema,
  lengthMetres:Length.nullable(),boltCount:z.number().int().nonnegative().max(10000).nullable(),
  gearNotes:Text,firstAscent:z.string().max(2000),obligatoryGrade:StatedGradeSchema.nullable(),
  aidGrade:z.string().max(100).nullable(),seriousness:z.string().max(2000).nullable(),
  equipmentObservations:z.array(EquipmentObservationSchema).max(100),
  /** Quickdraws to bring and the shortest single rope that does the climb (and its lower-off).
   * Optional so that every record written before they existed keeps its exact serialization. */
  quickdrawCount:z.number().int().nonnegative().max(200).nullable().optional(),
  ropeLengthMetres:z.number().finite().positive().max(200).nullable().optional(),
}).strict();
export type RopedClimb=z.infer<typeof RopedClimbSchema>;
export const VariantStatusSchema=z.enum(['PROJECT','UNKNOWN','ESTABLISHED']);
export const RouteStructureSchema=z.object({schemaVersion:z.literal(1),
  pitchIds:z.array(Id).max(100).refine(ids=>new Set(ids).size===ids.length,'A route lists each pitch once'),
  pitchSequenceComplete:z.boolean(),statedPitchCount:z.number().int().positive().max(100).nullable(),
  variantOfId:Id.nullable(),variantStatus:VariantStatusSchema.optional(),belays:z.array(BelaySchema).max(200),
  startDirections:Text,startSegmentIds:z.array(Id).max(512),descents:z.array(RouteDescentSchema).max(20),
}).strict().superRefine((route,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(route.pitchSequenceComplete&&route.statedPitchCount!==null&&route.statedPitchCount!==(route.pitchIds.length||1))
    issue('A complete route has all its stated pitches');
  if(new Set(route.belays.map(b=>b.id)).size!==route.belays.length||new Set(route.descents.map(d=>d.id)).size!==route.descents.length)
    issue('Belays and descents have unique stable identities');
  const belays=new Set(route.belays.map(b=>b.id));
  for(const descent of route.descents)for(const step of descent.steps)if(step.kind==='RAPPEL')
    for(const id of [step.fromBelayId,step.toBelayId])if(id&&!belays.has(id))issue('A rappel references a recorded belay');
});
export const PitchStructureSchema=z.object({schemaVersion:z.literal(1),startBelayId:Id.nullable(),endBelayId:Id.nullable()}).strict();
/** The kinds of routes a cliff holds as its author recorded them when adding it ("Add climbing place", user
 * 2026-11-12): sport, trad, multi-pitch, any mix, or absent when not yet known. Its routes' own protection takes over
 * once they exist. */
export const CliffRouteKindSchema=z.enum(['sport','trad','multipitch']);
export type CliffRouteKind=z.infer<typeof CliffRouteKindSchema>;
export const CliffDetailsSchema=z.object({schemaVersion:z.literal(1),heightMetres:Length.nullable(),
  aspectDegrees:z.number().finite().min(0).lt(360).nullable(),notes:Text,
  routeKinds:z.array(CliffRouteKindSchema).max(3).refine(kinds=>new Set(kinds).size===kinds.length,'Each route kind once').optional()}).strict();
export const emptyRopedClimb=():RopedClimb=>({schemaVersion:1,protectionStyle:'UNKNOWN',lengthMetres:null,boltCount:null,
  gearNotes:'',firstAscent:'',obligatoryGrade:null,aidGrade:null,seriousness:null,equipmentObservations:[]});
export const emptyRouteStructure=():z.infer<typeof RouteStructureSchema>=>({schemaVersion:1,pitchIds:[],pitchSequenceComplete:false,
  statedPitchCount:null,variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[]});
export const isRopedClimb=(kind:string)=>kind==='ROUTE'||kind==='PITCH';
export const isClimb=(kind:string)=>kind==='PROBLEM'||isRopedClimb(kind);

/** Only walks join the ordinary navigation graph. Rappels never become walkable edges. */
export function routePathReferences(route:z.infer<typeof RouteStructureSchema>):string[]{
  return [...new Set([...route.startSegmentIds,...route.descents.flatMap(d=>d.steps.flatMap(s=>s.kind==='WALK'?s.segmentIds:[]))])];
}
