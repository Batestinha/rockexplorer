import {z} from 'zod';
import {PATH_SAC_SCALES} from './path-topology.js';
import {APPROACH_PASSAGE_KINDS} from './approach-passages.js';
import {approachMetres,type ApproachCoordinate} from './approach-network.js';

/** Approach metrics the owner derives from the stored walk and the terrain (2026-11-19).
 *
 * The user, 2026-11-19: "all approaches need to have their steepness, distance and exposure calculated automatically and a
 * prefered approach should be calculated as well, which is rendered differently from non prefered approaches. When a sector
 * is mono approach, it is automatically the prefered. the preferd approach calculation reruns when new aproaches are added.
 * This was at one point described in prior code, to some extent."
 *
 * The prior code is rockdev-contracts approach-metrics (elevation points, MEDIAN3_DEADBAND_V1 summary, steepness stars from
 * the steepest ~30 m grade: ≤8% 3★, ≤15% 2★). It ran in Rockdev's browser only. These are the shared, owner-side versions;
 * the thresholds below are e7's approved defaults (2026-11-19) and are named so they can be tuned. */

export type ApproachElevationPoint={coordinate:ApproachCoordinate;distanceMetres:number};
/** Bounded, distance-based samples that follow every bend of the walk (prior code, unchanged). */
export function approachElevationPoints(coordinates:readonly ApproachCoordinate[],spacingMetres=10,maximum=2048):ApproachElevationPoint[]{
  if(coordinates.length<2||coordinates.length>65_536||!Number.isFinite(spacingMetres)||spacingMetres<=0||
    !Number.isInteger(maximum)||maximum<2||maximum>2048)throw Error('Invalid approach sampling bounds');
  if(coordinates.some(p=>!Number.isFinite(p[0])||!Number.isFinite(p[1])||Math.abs(p[0])>180||Math.abs(p[1])>85))throw Error('Invalid approach coordinate');
  const lengths=[0];for(let i=1;i<coordinates.length;i++)lengths.push(lengths[i-1]!+approachMetres(coordinates[i-1]!,coordinates[i]!));
  const total=lengths.at(-1)!;if(total<=0||total>100_000)throw Error('Approach length is outside its sampling bounds');
  const count=Math.min(maximum,Math.max(2,Math.ceil(total/spacingMetres)+1));let segment=1;
  return Array.from({length:count},(_,i)=>{const distanceMetres=total*i/(count-1);
    while(segment<lengths.length-1&&lengths[segment]!<distanceMetres)segment++;
    const start=coordinates[segment-1]!,end=coordinates[segment]!,length=lengths[segment]!-lengths[segment-1]!;
    const fraction=length===0?0:(distanceMetres-lengths[segment-1]!)/length;
    return {distanceMetres,coordinate:[start[0]+fraction*(end[0]-start[0]),start[1]+fraction*(end[1]-start[1])]};});
}

/** Steepness is judged on the steepest grade over a window of max(STEEPNESS_WINDOW_METRES, 3 × sample spacing), so a
 * single DEM step cannot decide it. The PRIOR code's values (rockdev-contracts approachSteepnessStars): moving one
 * implementation into core must not change the stars Rockdev already shows (e7, 2026-11-19; the user: "This was at one
 * point described in prior code"). Alternative considered: 10% / 25% sustained over 50 m. */
export const STEEPNESS_WINDOW_METRES=30;
/** Steepest grade ≤ this is gentle (3★); ≤ STEEPNESS_MODERATE_PERCENT is moderate (2★); above it is steep (1★). */
export const STEEPNESS_GENTLE_PERCENT=8,STEEPNESS_MODERATE_PERCENT=15;

export type ApproachElevationSummary={status:'COMPLETE'|'PARTIAL'|'UNAVAILABLE';ascentMetres:number|null;descentMetres:number|null;
  meanGradePercent?:number;steepestGradePercent?:number;gradeWindowMetres?:number;sampledFraction:number;sampleSpacingMetres:number;
  noiseThresholdMetres:number;method:'MEDIAN3_DEADBAND_V1'};
/** Ascent and descent after a 3-sample median and a dead band (prior code), plus the steepest grade over `gradeWindowMetres`. */
export function approachElevationSummary(points:readonly ApproachElevationPoint[],heights:readonly (number|null)[],noiseThresholdMetres=3,
  gradeWindowMetres?:number):ApproachElevationSummary{
  if(points.length<2||points.length>2048||points.length!==heights.length||!Number.isFinite(noiseThresholdMetres)||noiseThresholdMetres<0)
    throw Error('Elevation samples must match the bounded path');
  if(points[0]!.distanceMetres!==0||points.some((p,i)=>!Number.isFinite(p.distanceMetres)||i>0&&p.distanceMetres<=points[i-1]!.distanceMetres))
    throw Error('Elevation samples must have increasing path distances');
  const values=heights.map(value=>value!==null&&Number.isFinite(value)&&Math.abs(value)<=12_000?value:null);
  const valid=values.filter(value=>value!==null).length,total=points.at(-1)!.distanceMetres;
  const covered=points.reduce((sum,p,i)=>sum+(i>0&&values[i]!==null&&values[i-1]!==null?p.distanceMetres-points[i-1]!.distanceMetres:0),0);
  const common={sampledFraction:covered/total,sampleSpacingMetres:Math.max(...points.slice(1).map((p,i)=>p.distanceMetres-points[i]!.distanceMetres)),
    noiseThresholdMetres,method:'MEDIAN3_DEADBAND_V1' as const};
  if(valid!==values.length)return {...common,status:valid?'PARTIAL':'UNAVAILABLE',ascentMetres:null,descentMetres:null};
  const smooth=(values as number[]).map((value,i)=>i===0||i===values.length-1?value:[values[i-1]!,value,values[i+1]!].sort((a,b)=>a-b)[1]!);
  let last=smooth[0]!,ascentMetres=0,descentMetres=0;
  for(let i=1;i<smooth.length;i++){const delta=smooth[i]!-last;
    if(Math.abs(delta)<noiseThresholdMetres&&i<smooth.length-1)continue;
    ascentMetres+=Math.max(0,delta);descentMetres+=Math.max(0,-delta);last=smooth[i]!;}
  const window=gradeWindowMetres??Math.max(STEEPNESS_WINDOW_METRES,3*common.sampleSpacingMetres);let steepestGradePercent=0,end=1;
  for(let start=0;start<points.length-1;start++){
    end=Math.max(end,start+1);while(end<points.length-1&&points[end]!.distanceMetres-points[start]!.distanceMetres<window)end++;
    const span=points[end]!.distanceMetres-points[start]!.distanceMetres;
    if(span>=Math.min(window,total))steepestGradePercent=Math.max(steepestGradePercent,Math.abs(smooth[end]!-smooth[start]!)/span*100);
  }
  return {...common,status:'COMPLETE',ascentMetres,descentMetres,meanGradePercent:(ascentMetres+descentMetres)/total*100,steepestGradePercent,gradeWindowMetres:window};
}
/** APPROACH_STEEPNESS stars (3 is gentlest) from the sustained steepest grade; unknown unless the profile is complete. */
export function approachSteepnessStars(elevation:ApproachElevationSummary|undefined):1|2|3|undefined{
  const grade=elevation?.steepestGradePercent;
  return elevation?.status!=='COMPLETE'||grade===undefined?undefined:grade<=STEEPNESS_GENTLE_PERCENT?3:grade<=STEEPNESS_MODERATE_PERCENT?2:1;
}

/** Exposure: steep ground beside the walk. Terrain slope is read within EXPOSURE_BESIDE_METRES on either side, every
 * sample; more than EXPOSURE_RUN_METRES of walk beside ≥EXPOSURE_HIGH_DEGREES ground is HIGH, beside ≥EXPOSURE_MODERATE_DEGREES
 * MODERATE, otherwise LOW. Without terrain for most of the walk it is UNKNOWN, never guessed (defaults approved by e7 2026-11-19). */
export const EXPOSURE_BESIDE_METRES=5,EXPOSURE_RUN_METRES=20,EXPOSURE_HIGH_DEGREES=45,EXPOSURE_MODERATE_DEGREES=30,EXPOSURE_MINIMUM_COVERAGE=0.8;
export type ApproachExposureRating='LOW'|'MODERATE'|'HIGH'|'UNKNOWN';
export type ApproachExposure={rating:ApproachExposureRating;highMetres:number;moderateMetres:number;sampledFraction:number};
/** `besideSlopeDegrees[i]` holds the slopes read beside sample i (null where the terrain has no value). */
export function approachExposure(points:readonly ApproachElevationPoint[],besideSlopeDegrees:readonly (readonly (number|null)[])[]):ApproachExposure{
  if(points.length<2||points.length!==besideSlopeDegrees.length)throw Error('Exposure samples must match the path');
  let high=0,moderate=0,covered=0;
  for(let i=1;i<points.length;i++){
    const step=points[i]!.distanceMetres-points[i-1]!.distanceMetres,beside=[...besideSlopeDegrees[i-1]!,...besideSlopeDegrees[i]!];
    const known=beside.filter((v):v is number=>v!==null&&Number.isFinite(v));if(!known.length)continue;
    covered+=step;const steepest=Math.max(...known);
    if(steepest>=EXPOSURE_HIGH_DEGREES)high+=step;if(steepest>=EXPOSURE_MODERATE_DEGREES)moderate+=step;
  }
  const total=points.at(-1)!.distanceMetres,sampledFraction=total>0?covered/total:0;
  const rating:ApproachExposureRating=sampledFraction<EXPOSURE_MINIMUM_COVERAGE?'UNKNOWN':high>EXPOSURE_RUN_METRES?'HIGH':moderate>EXPOSURE_RUN_METRES?'MODERATE':'LOW';
  return {rating,highMetres:high,moderateMetres:moderate,sampledFraction};
}
/** APPROACH_SAFETY stars (3 is safest) from the exposure rating. */
export const approachSafetyStars=(exposure:ApproachExposureRating):1|2|3|undefined=>exposure==='LOW'?3:exposure==='MODERATE'?2:exposure==='HIGH'?1:undefined;

/** Tobler's hiking function (1993): speed = 6·e^(−3.5·|slope + 0.05|) km/h. The walking time over the profile ranks
 * approaches; exposure adds a caution penalty so a short exposed walk does not beat a safe one by seconds.
 *
 * The function is for walking slopes. Past about 70 % its exponential runs away: a terrain step on a cliff edge would take
 * hours. There a step takes at most its flat time plus the scrambling pace of a vertical passage, 1 min per 5 m of height. */
export const STEEP_SECONDS_PER_VERTICAL_METRE=12;
export const TOBLER_EXPOSURE_PENALTY:Readonly<Record<ApproachExposureRating,number>>={LOW:1,UNKNOWN:1,MODERATE:1.15,HIGH:1.5};
export function toblerSeconds(points:readonly ApproachElevationPoint[],heights:readonly (number|null)[]):number|null{
  if(points.length<2||points.length!==heights.length||heights.some(h=>h===null||!Number.isFinite(h)))return null;
  let seconds=0;
  for(let i=1;i<points.length;i++){
    const run=points[i]!.distanceMetres-points[i-1]!.distanceMetres;if(run<=0)continue;
    const rise=heights[i]!-heights[i-1]!,pace=(slope:number)=>3.6/(6*Math.exp(-3.5*Math.abs(slope+0.05)));
    seconds+=Math.min(run*pace(rise/run),run*pace(0)+Math.abs(rise)*STEEP_SECONDS_PER_VERTICAL_METRE);
  }
  return seconds;
}

/** Terrain-derived metrics of an approach's stored walk, with the basis they were computed from (2.4.4: DTM exposure). */
export const ApproachMetricsV1Schema=z.object({schemaVersion:z.literal(1),
  distanceMetres:z.number().finite().positive().max(100_000),
  elevation:z.object({status:z.enum(['COMPLETE','PARTIAL','UNAVAILABLE']),ascentMetres:z.number().finite().nonnegative().nullable(),
    descentMetres:z.number().finite().nonnegative().nullable(),steepestGradePercent:z.number().finite().nonnegative().optional(),
    gradeWindowMetres:z.number().finite().positive().optional(),sampledFraction:z.number().min(0).max(1)}).strict(),
  steepnessStars:z.union([z.literal(1),z.literal(2),z.literal(3)]).nullable(),
  exposure:z.object({rating:z.enum(['LOW','MODERATE','HIGH','UNKNOWN']),highMetres:z.number().finite().nonnegative(),
    moderateMetres:z.number().finite().nonnegative(),sampledFraction:z.number().min(0).max(1)}).strict(),
  safetyStars:z.union([z.literal(1),z.literal(2),z.literal(3)]).nullable(),
  toblerSeconds:z.number().finite().nonnegative().nullable(),
  basis:z.object({method:z.literal('APPROACH_DERIVATIONS_V1'),demSourceId:z.string().min(1).max(240).nullable(),
    demSha256:z.string().regex(/^[a-f0-9]{64}$/u).nullable(),slopeMethod:z.enum(['LIDAR_SLOPE','DTM_DERIVED_10M']).nullable(),
    walkSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict(),
}).strict();
const Elevation=ApproachMetricsV1Schema.shape.elevation,Stars=ApproachMetricsV1Schema.shape.steepnessStars;
/** 2.8.0 readers (user 2026-11-20: "no terrain exposure, keep it sac derived"): exposure from the walk's SAC grades and its
 * technical passages; steepness, distance and Tobler time stay terrain-derived, with vertical passages skipped and timed by
 * their allowance (approach-passages.ts). The owner emits v2 only with CLIMBING_APPROACH_EXPOSURE_V2 on. */
export const ApproachMetricsV2Schema=z.object({schemaVersion:z.literal(2),
  distanceMetres:z.number().finite().positive().max(100_000),elevation:Elevation,steepnessStars:Stars,
  exposure:z.object({rating:z.enum(['LOW','MODERATE','HIGH','UNKNOWN']),
    sac:z.object({highest:z.enum(PATH_SAC_SCALES).nullable(),gradedFraction:z.number().min(0).max(1),
      distribution:z.array(z.object({scale:z.enum(PATH_SAC_SCALES),metres:z.number().finite().nonnegative()}).strict()).max(PATH_SAC_SCALES.length)}).strict(),
    passages:z.object({rating:z.enum(['NONE','MODERATE','HIGH']),kinds:z.array(z.enum(APPROACH_PASSAGE_KINDS)).max(APPROACH_PASSAGE_KINDS.length)}).strict()}).strict(),
  safetyStars:Stars,
  /** Walking time on the terrain, vertical passages excluded; their allowance is passageSeconds. */
  toblerSeconds:z.number().finite().nonnegative().nullable(),passageSeconds:z.number().finite().nonnegative(),
  basis:z.object({method:z.literal('SAC_PASSAGES_V1'),demSourceId:z.string().min(1).max(240).nullable(),
    demSha256:z.string().regex(/^[a-f0-9]{64}$/u).nullable(),graphSha256:z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
    networkReleaseId:z.string().min(1).max(240).nullable(),walkSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict(),
}).strict();
/** Readers accept both: v1 until the owner's flip, v2 after (approach exposure plan, docs/approach-exposure-sac.md). */
export const ApproachMetricsSchema=z.discriminatedUnion('schemaVersion',[ApproachMetricsV1Schema,ApproachMetricsV2Schema]);
export type ApproachMetrics=z.infer<typeof ApproachMetricsSchema>;
export type ApproachMetricsV1=z.infer<typeof ApproachMetricsV1Schema>;
export type ApproachMetricsV2=z.infer<typeof ApproachMetricsV2Schema>;
