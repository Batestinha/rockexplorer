import type {ApproachCoordinate} from './approach-network.js';
import {approachElevationSummary,approachSafetyStars,approachSteepnessStars,toblerSeconds,type ApproachElevationPoint,
  type ApproachElevationSummary,type ApproachMetricsV2} from './approach-metrics.js';
import {combinedExposure,passageAllowanceSeconds,passagesRating,sacRating,PASSAGE_WALK_METRES,VERTICAL_PASSAGE_KINDS,
  type ApproachPassage} from './approach-passages.js';
import {PATH_SAC_SCALES} from './path-topology.js';
import {cumulativeMetres,nearestOnLine} from './approach-snap.js';

/** Approach metrics v2 (docs/approach-exposure-sac.md, e7's rulings Q1–Q6): exposure from the walk's SAC grades and its
 * technical passages, not from terrain; steepness and walking time skip a vertical passage's span and add its allowance.
 * Pure: the owner supplies the samples' grades (FOLLOW edges, Rockdev path metadata, map-matched ways) and the terrain. */
export type SacScale=typeof PATH_SAC_SCALES[number];
export type SampleGrade=SacScale|null;

/** Metres of walk per SAC grade: each step between two samples takes its start sample's grade (null is ungraded). */
export function sacSummary(points:readonly ApproachElevationPoint[],grades:readonly SampleGrade[]):ApproachMetricsV2['exposure']['sac']{
  if(points.length<2||points.length!==grades.length)throw Error('SAC grades must match the walk samples');
  const metres=new Map<SacScale,number>();let graded=0;
  for(let i=1;i<points.length;i++){const grade=grades[i-1]??null,step=points[i]!.distanceMetres-points[i-1]!.distanceMetres;
    if(!grade||step<=0)continue;metres.set(grade,(metres.get(grade)??0)+step);graded+=step;}
  const total=points.at(-1)!.distanceMetres,distribution=PATH_SAC_SCALES.filter(s=>metres.has(s)).map(scale=>({scale,metres:metres.get(scale)!}));
  return {highest:distribution.at(-1)?.scale??null,gradedFraction:total>0?Math.min(1,graded/total):0,distribution};
}

/** Which steps lie inside a vertical passage's span (a rappel, climb, downclimb, scramble, ladder or rungs): from its top to
 * its bottom when both are on the walk, else ±max(10 m, its height) around the top. A passage farther than
 * PASSAGE_WALK_METRES from the walk, or without a point, has no span here (it still rates and takes its allowance). */
export function verticalSpanSteps(walk:readonly ApproachCoordinate[],points:readonly ApproachElevationPoint[],
  passages:readonly Pick<ApproachPassage,'kind'|'position'|'verticalMetres'>[]):boolean[]{
  const lengths=cumulativeMetres(walk),total=lengths.at(-1)!,scale=total>0?points.at(-1)!.distanceMetres/total:1;
  const along=(point:ApproachCoordinate|null|undefined)=>{if(!point)return undefined;const p=nearestOnLine(point,walk,lengths);
    return p&&p.distance<=PASSAGE_WALK_METRES?p.fraction*total*scale:undefined;};
  const spans:[number,number][]=[];
  for(const passage of passages){if(!VERTICAL_PASSAGE_KINDS.has(passage.kind))continue;
    const top=along(passage.position.point);if(top===undefined)continue;
    const bottom=along(passage.position.bottom);
    if(bottom!==undefined&&Math.abs(bottom-top)>0)spans.push([Math.min(top,bottom),Math.max(top,bottom)]);
    else{const reach=Math.max(10,passage.verticalMetres??0);spans.push([top-reach,top+reach]);}
  }
  return points.map((p,i)=>{if(i===0)return false;const mid=(p.distanceMetres+points[i-1]!.distanceMetres)/2;
    return spans.some(([a,b])=>mid>=a&&mid<=b);});
}

/** The walking profile without the vertical spans: each run of walked steps, rebased to start at 0. */
function walkedPieces(points:readonly ApproachElevationPoint[],heights:readonly (number|null)[],inSpan:readonly boolean[]){
  const pieces:{points:ApproachElevationPoint[];heights:(number|null)[]}[]=[];let current:{points:ApproachElevationPoint[];heights:(number|null)[]}|undefined;
  for(let i=1;i<points.length;i++){
    if(inSpan[i]){current=undefined;continue;}
    if(!current){current={points:[points[i-1]!],heights:[heights[i-1]??null]};pieces.push(current);}
    current.points.push(points[i]!);current.heights.push(heights[i]??null);
  }
  return pieces.map(piece=>{const base=piece.points[0]!.distanceMetres;
    return {points:piece.points.map(p=>({...p,distanceMetres:p.distanceMetres-base})),heights:piece.heights};});
}
/** The elevation summary of the walked pieces together: ascent, descent and the steepest window never cross a span. */
export function walkedElevation(points:readonly ApproachElevationPoint[],heights:readonly (number|null)[],inSpan:readonly boolean[]):ApproachElevationSummary{
  if(!inSpan.some(Boolean))return approachElevationSummary(points,heights);
  const summaries=walkedPieces(points,heights,inSpan).filter(p=>p.points.length>=2&&p.points.at(-1)!.distanceMetres>0)
    .map(p=>({summary:approachElevationSummary(p.points,p.heights),metres:p.points.at(-1)!.distanceMetres}));
  const walked=summaries.reduce((s,p)=>s+p.metres,0);
  if(!summaries.length||walked<=0)return {status:'UNAVAILABLE',ascentMetres:null,descentMetres:null,sampledFraction:0,sampleSpacingMetres:0,noiseThresholdMetres:3,method:'MEDIAN3_DEADBAND_V1'};
  const complete=summaries.every(p=>p.summary.status==='COMPLETE');
  const sampledFraction=summaries.reduce((s,p)=>s+p.summary.sampledFraction*p.metres,0)/walked;
  const common={sampledFraction,sampleSpacingMetres:Math.max(...summaries.map(p=>p.summary.sampleSpacingMetres)),noiseThresholdMetres:3,method:'MEDIAN3_DEADBAND_V1' as const};
  if(!complete)return {...common,status:summaries.some(p=>p.summary.status!=='UNAVAILABLE')?'PARTIAL':'UNAVAILABLE',ascentMetres:null,descentMetres:null};
  const ascentMetres=summaries.reduce((s,p)=>s+p.summary.ascentMetres!,0),descentMetres=summaries.reduce((s,p)=>s+p.summary.descentMetres!,0);
  // The steepest window is judged on pieces long enough for it; a piece shorter than the window says nothing about it.
  const windowed=summaries.filter(p=>p.metres>=(p.summary.gradeWindowMetres??Infinity));
  const steepest=(windowed.length?windowed:summaries).map(p=>p.summary.steepestGradePercent??0);
  return {...common,status:'COMPLETE',ascentMetres,descentMetres,meanGradePercent:(ascentMetres+descentMetres)/walked*100,
    steepestGradePercent:Math.max(...steepest),gradeWindowMetres:Math.max(...summaries.map(p=>p.summary.gradeWindowMetres??0))};
}
/** Walking time over the walked pieces (Tobler); null unless every walked sample has a height. */
export function walkedToblerSeconds(points:readonly ApproachElevationPoint[],heights:readonly (number|null)[],inSpan:readonly boolean[]):number|null{
  if(!inSpan.some(Boolean))return toblerSeconds(points,heights);
  let seconds=0;for(const piece of walkedPieces(points,heights,inSpan)){if(piece.points.length<2)continue;
    const s=toblerSeconds(piece.points,piece.heights);if(s===null)return null;seconds+=s;}
  return seconds;
}

export type ApproachMetricsV2Input={walk:readonly ApproachCoordinate[];points:readonly ApproachElevationPoint[];heights:readonly (number|null)[];
  grades:readonly SampleGrade[];passages:readonly ApproachPassage[];distanceMetres:number;walkSha256:string;
  demSourceId:string|null;demSha256:string|null;graphSha256:string|null;networkReleaseId:string|null};
export function approachMetricsV2(input:ApproachMetricsV2Input):ApproachMetricsV2{
  const inSpan=verticalSpanSteps(input.walk,input.points,input.passages);
  const summary=walkedElevation(input.points,input.heights,inSpan);
  const sac=sacSummary(input.points,input.grades);
  const passageRating=passagesRating(input.passages);
  const rating=combinedExposure(sacRating(sac),passageRating);
  return {schemaVersion:2,distanceMetres:input.distanceMetres,
    elevation:{status:summary.status,ascentMetres:summary.ascentMetres,descentMetres:summary.descentMetres,
      ...(summary.steepestGradePercent!==undefined?{steepestGradePercent:summary.steepestGradePercent}:{}),
      ...(summary.gradeWindowMetres!==undefined?{gradeWindowMetres:summary.gradeWindowMetres}:{}),sampledFraction:summary.sampledFraction},
    steepnessStars:approachSteepnessStars(summary)??null,
    exposure:{rating,sac,passages:{rating:passageRating,kinds:[...new Set(input.passages.map(p=>p.kind))].sort()}},
    safetyStars:approachSafetyStars(rating)??null,
    toblerSeconds:walkedToblerSeconds(input.points,input.heights,inSpan),
    passageSeconds:input.passages.reduce((s,p)=>s+passageAllowanceSeconds(p),0),
    basis:{method:'SAC_PASSAGES_V1',demSourceId:input.demSourceId,demSha256:input.demSha256,graphSha256:input.graphSha256,
      networkReleaseId:input.networkReleaseId,walkSha256:input.walkSha256}};
}
