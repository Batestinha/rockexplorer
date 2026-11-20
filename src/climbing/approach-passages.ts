import {z} from 'zod';
import {ApproachCoordinateSchema} from './approach-network.js';
import {PATH_SAC_SCALES} from './path-topology.js';

/** Approach exposure from SAC grades and technical passages (user 2026-11-20 ~17:10Z, via e7: "no terrain exposure, keep it
 * sac derived"; rappels, via ferratas and climbing passages raise exposure; plan docs/approach-exposure-sac.md, rulings Q1–Q6).
 * 2.8.0 ships the readers: the passage record and the rating rules. The owner computes nothing with them until later. */

/** A technical passage on an approach: a step that is not walking. */
export const APPROACH_PASSAGE_KINDS=['RAPPEL','VIA_FERRATA','CLIMB','DOWNCLIMB','SCRAMBLE','LADDER','RUNGS','CHAINS','FIXED_ROPE','ASSISTED'] as const;
export type ApproachPassageKind=typeof APPROACH_PASSAGE_KINDS[number];
/** Passages that rate an approach HIGH: a rope, a via ferrata, or hands on rock (SCRAMBLE: unroped, e7 Q2). */
export const HIGH_PASSAGE_KINDS:ReadonlySet<ApproachPassageKind>=new Set(['RAPPEL','VIA_FERRATA','CLIMB','DOWNCLIMB','SCRAMBLE']);
/** Passages that are a vertical step: steepness and walking time skip their span, which takes an allowance instead. */
export const VERTICAL_PASSAGE_KINDS:ReadonlySet<ApproachPassageKind>=new Set(['RAPPEL','CLIMB','DOWNCLIMB','SCRAMBLE','LADDER','RUNGS']);

const Metres=z.number().finite().nonnegative().max(2000);
export const ApproachPassageSchema=z.object({
  passageId:z.string().uuid(),
  kind:z.enum(APPROACH_PASSAGE_KINDS),
  /** Where on the walk: the top of a rappel or climb; `bottom` its other end when known. Without a point, `at` says what
   * the guide says (the start, the end, somewhere along it, or nothing). */
  position:z.object({point:ApproachCoordinateSchema.nullable(),bottom:ApproachCoordinateSchema.optional(),
    at:z.enum(['START','END','ALONG','UNKNOWN']),precision:z.enum(['PRECISE','APPROXIMATE','SKETCH','UNKNOWN'])}).strict(),
  verticalMetres:Metres.nullable().optional(),lengthMetres:Metres.nullable().optional(),
  /** As printed ("IV", "4a", "K3"). */
  grade:z.string().trim().min(1).max(40).nullable().optional(),
  gear:z.object({ropeMetres:Metres.nullable().optional(),harness:z.boolean().nullable().optional(),
    anchors:z.enum(['FIXED','NATURAL','NONE','UNKNOWN']).optional(),
    items:z.array(z.string().trim().min(1).max(80)).max(16).optional()}).strict(),
  /** No retreat once done (a pull-down rappel); null when the guide does not say. */
  committing:z.boolean().nullable(),
  /** As walked in: a rappel DOWN is a climb UP on the way out. */
  direction:z.enum(['DOWN','UP','BOTH']).nullable(),
  note:z.string().trim().min(1).max(500).optional(),
  evidenceIds:z.array(z.string().min(1).max(240)).max(64),
  /** SOURCE: a guide states it (with evidence). OSM: the owner found a tagged way on the walk. PERSON: an editor's. */
  origin:z.enum(['SOURCE','OSM','PERSON']),
  osmWayIds:z.array(z.string().regex(/^[1-9][0-9]{0,19}$/u)).max(32).optional(),
  /** The climbs it serves when the guide scopes it (a2, 2.8.2: "Para as vias 1 e 2 … acesso em rappel"; the rest by a
   * downclimb); absent, it serves the whole approach. The owner checks they are climbs of the approach's sector. */
  climbIds:z.array(z.string().uuid()).max(64).optional(),
}).strict().superRefine((p,ctx)=>{
  const issue=(message:string)=>ctx.addIssue({code:'custom',message});
  if(p.origin==='SOURCE'&&!p.evidenceIds.length)issue('A guide passage keeps its evidence');
  if(p.origin==='OSM'&&!p.osmWayIds?.length)issue('An OSM passage names its ways');
  if(p.origin!=='OSM'&&p.osmWayIds)issue('Only an OSM passage names ways');
  if(p.position.bottom&&!p.position.point)issue('A passage bottom needs its top');
  if(p.climbIds&&new Set(p.climbIds).size!==p.climbIds.length)issue('A passage names each climb it serves once');
});
export type ApproachPassage=z.infer<typeof ApproachPassageSchema>;
export const ApproachPassagesSchema=z.array(ApproachPassageSchema).max(32)
  .refine(list=>new Set(list.map(p=>p.passageId)).size===list.length,'Passage identities must be unique');

export type ExposureRating='LOW'|'MODERATE'|'HIGH'|'UNKNOWN';
export type PassagesRating='NONE'|'MODERATE'|'HIGH';
/** HIGH for a rope, a via ferrata or hands on rock; at least MODERATE for ladders, rungs, chains, a handline or assistance. */
export const passageRating=(kind:ApproachPassageKind):Exclude<PassagesRating,'NONE'>=>HIGH_PASSAGE_KINDS.has(kind)?'HIGH':'MODERATE';
export function passagesRating(passages:readonly Pick<ApproachPassage,'kind'>[]):PassagesRating{
  return passages.some(p=>passageRating(p.kind)==='HIGH')?'HIGH':passages.length?'MODERATE':'NONE';
}
/** LOW claims the whole walk is easy, so it needs this share of the walk graded (the coverage bar the DTM rule used). */
export const SAC_LOW_MINIMUM_GRADED=0.8;
/** The SAC rating of a walk (Rockdev's old approachExposureStars mapping): T4–T6 HIGH and T2–T3 MODERATE from any known
 * stretch; strolling/T1 LOW only with ≥80% of the walk graded (e7 Q1); otherwise UNKNOWN, never guessed. */
export function sacRating(sac:{highest:typeof PATH_SAC_SCALES[number]|null;gradedFraction:number}):ExposureRating{
  if(!sac.highest)return 'UNKNOWN';
  const rank=PATH_SAC_SCALES.indexOf(sac.highest);
  return rank>=4?'HIGH':rank>=2?'MODERATE':sac.gradedFraction>=SAC_LOW_MINIMUM_GRADED?'LOW':'UNKNOWN';
}
/** Exposure is the worse of the SAC rating and the passages: a known passage decides even on an ungraded walk. */
export function combinedExposure(sac:ExposureRating,passages:PassagesRating):ExposureRating{
  if(sac==='HIGH'||passages==='HIGH')return 'HIGH';
  if(sac==='MODERATE'||passages==='MODERATE')return 'MODERATE';
  return sac;
}
/** Time a vertical passage takes instead of walking its span (e7 Q3): a rappel 10 min plus 1 min per 10 m; a climb,
 * downclimb or scramble 5 min plus 1 min per 5 m (of height, else length); ladders and rungs are walked at Tobler. */
export function passageAllowanceSeconds(p:Pick<ApproachPassage,'kind'|'verticalMetres'|'lengthMetres'>):number{
  const metres=p.verticalMetres??p.lengthMetres??0;
  if(p.kind==='RAPPEL')return 600+60*Math.ceil(metres/10);
  if(p.kind==='CLIMB'||p.kind==='DOWNCLIMB'||p.kind==='SCRAMBLE')return 300+60*Math.ceil(metres/5);
  return 0;
}
/** How far a positioned passage may lie from its walk (the delivery rule and the border audit). */
export const PASSAGE_WALK_METRES=25;
