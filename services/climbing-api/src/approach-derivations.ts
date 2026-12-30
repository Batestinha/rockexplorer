import {createHash} from 'node:crypto';
import {approachLength,type ApproachCoordinate} from '../../../dist/climbing/approach-network.js';
import {approachPresentation} from '../../../dist/climbing/access-presentation.js';
import {reviewedWalk} from '../../../dist/climbing/walk-state.js';
import {APPROACH_TERMINAL_FREE_METRES} from '../../../dist/climbing/approach-terminal.js';
import {approachElevationPoints,approachElevationSummary,approachSteepnessStars,approachExposure,approachSafetyStars,toblerSeconds,
  EXPOSURE_BESIDE_METRES} from '../../../dist/climbing/approach-metrics.js';
import {decideSectorPreference,type PreferenceCandidate} from '../../../dist/climbing/approach-preference.js';
import type {ApproachMetrics,ClimbingRecord} from '../../../dist/climbing/model.js';
import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import type {TerrainSampler} from './terrain-sampler.js';
import {approachMetricsV2,sacSummary,type SampleGrade} from '../../../dist/climbing/approach-exposure-v2.js';
import {combinedExposure,passagesRating,sacRating,VERTICAL_PASSAGE_KINDS,type ApproachPassage} from '../../../dist/climbing/approach-passages.js';
import {derivedPassages,gradedLines,matchedGrades,sampleGrades} from './approach-grading.js';
import {approachExposureV2} from './approach-exposure-gate.js';

/** Approach derivations (user 2026-11-19): every approach's distance, steepness and exposure from its stored walk and the
 * pinned DTM, and every sector's preferred approach. Runs after the terminal pass, so a walk is measured from its parking
 * to the sector border as stored. Writes only what changes: an approach whose walk and terrain are unchanged keeps its
 * metrics without a terrain read; a sector whose decision is unchanged is not rewritten. */
/** CLIMBING_APPROACH_DERIVATIONS turns on the writers of the new fields (approachMetrics, approachPreference.basis, the
 * computed walk's computedApproach). Every reader must accept them first: both apps' vendored core ≥ 2.4.4 and Rockingest's
 * schema copy (docs/climbing-core.md, "Approach derivations", flip check). The value names who checked. Previews run
 * regardless: they write nothing. */
export function approachDerivationsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_APPROACH_DERIVATIONS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_APPROACH_DERIVATIONS must be off, or on:readers-checked:<who/when> after the flip check');
}
export const APPROACH_DERIVATIONS_ACTOR='service:rockexplorer:approach-derivations';
export const APPROACH_DERIVATIONS_DECISION='approach-derivations:v1';
export type DerivationEntry={approachId:string;sectorId:string;distanceMetres:number|null;steepnessStars:1|2|3|null;
  exposure:ApproachMetrics['exposure']['rating']|null;toblerSeconds:number|null;preferred:boolean|null;tier:number|null;basis:string|null;
  changed:boolean;reused:boolean;error?:string};
export type DerivationPlan={changed:Map<string,RecordState>;entries:DerivationEntry[];
  /** Sectors left for the next pass: a terrain read failed or the pass's read budget ran out while measuring one of their
   * approaches, so nothing of theirs is stored (a partial measurement would look final). */
  deferred:string[]};
/** Thrown inside a measurement whose terrain reads did not all complete. */
class TerrainIncomplete extends Error{}

const active=(s:RecordState|undefined):s is RecordState=>Boolean(s&&s.record.stage!=='ARCHIVED');
const sha=(value:unknown)=>createHash('sha256').update(canonicalValue(value)).digest('hex');
/** A walk reaches its sector when its stored end is on the border: on it, crossing it, a routed extension, or the core
 * rule's short straight step. An estimated connector (a guess across a Valhalla NO_ROUTE) does not make a walk reach a
 * sector, so a walk to a sub-feature (Praia da Aroeira's Espigão cliff, 44.8 m dashed) is no candidate there. */
const reaches=(terminal:ClimbingRecord['approachTerminal'])=>Boolean(terminal&&(terminal.outcome==='ON_BORDER'||terminal.outcome==='CROSSED'||
  terminal.outcome==='EXTENDED'&&(terminal.route!=='FREE'||(terminal.gapMetres??Infinity)<=APPROACH_TERMINAL_FREE_METRES)));

async function metricsFor(walk:ApproachCoordinate[],terrain:TerrainSampler|undefined,previous:ApproachMetrics|undefined):Promise<{metrics:ApproachMetrics;reused:boolean}>{
  const walkSha256=sha(walk),distanceMetres=approachLength(walk);
  if(previous&&previous.basis.walkSha256===walkSha256&&previous.basis.demSha256===(terrain?.pin.sha256??null))return {metrics:previous,reused:true};
  const points=approachElevationPoints(walk,10),failures=terrain?.failures()??0;
  const heights=terrain?await terrain.heights(points):points.map(()=>null);
  const summary=approachElevationSummary(points,heights);
  const beside=terrain?await terrain.besideSlopes(points,EXPOSURE_BESIDE_METRES):points.map(()=>[]);
  if(terrain&&terrain.failures()>failures)throw new TerrainIncomplete('terrain reads incomplete');
  const exposure=approachExposure(points,beside);
  const metrics:ApproachMetrics={schemaVersion:1,distanceMetres,
    elevation:{status:summary.status,ascentMetres:summary.ascentMetres,descentMetres:summary.descentMetres,
      ...(summary.steepestGradePercent!==undefined?{steepestGradePercent:summary.steepestGradePercent}:{}),
      ...(summary.gradeWindowMetres!==undefined?{gradeWindowMetres:summary.gradeWindowMetres}:{}),sampledFraction:summary.sampledFraction},
    steepnessStars:approachSteepnessStars(summary)??null,exposure,safetyStars:approachSafetyStars(exposure.rating)??null,
    toblerSeconds:toblerSeconds(points,heights),
    basis:{method:'APPROACH_DERIVATIONS_V1',demSourceId:terrain?.pin.sourceId??null,demSha256:terrain?.pin.sha256??null,
      slopeMethod:terrain?.pin.slopeMethod??null,walkSha256}};
  return {metrics,reused:false};
}

/** Metrics v2 (CLIMBING_APPROACH_EXPOSURE_V2): the SAC grades of the walk and its passages (stated, and derived from the
 * traversed OSM ways) give exposure. Steepness and walking time are reused without a terrain read when the walk and the
 * terrain are unchanged and no vertical passage cuts it (then they equal v1's, which the flip reuses too). */
async function metricsV2For(approach:ClimbingRecord,records:ReadonlyMap<string,ClimbingRecord>,walk:ApproachCoordinate[],
  terrain:TerrainSampler|undefined,previous:ApproachMetrics|undefined,gate:NonNullable<ReturnType<typeof approachExposureV2>>):Promise<{metrics:ApproachMetrics;reused:boolean}>{
  const walkSha256=sha(walk),distanceMetres=approachLength(walk),points=approachElevationPoints(walk,10);
  const segments=approach.segmentIds.map(id=>records.get(id)).filter((r):r is ClimbingRecord=>r?.kind==='PATH_SEGMENT');
  const graded=await gradedLines(segments,gate.network);
  const matched=await matchedGrades(points,sampleGrades(points,graded.lines),gate.network);
  const grades:SampleGrade[]=matched.grades,graphSha256=matched.graphSha256;
  const passages:ApproachPassage[]=[...(approach.approachPassages??[]),...derivedPassages([...graded.lines,...matched.lines],approach.approachPassages??[])];
  const vertical=passages.some(p=>VERTICAL_PASSAGE_KINDS.has(p.kind)&&p.position.point);
  const releaseId=graded.releaseIds.join(',').slice(0,240)||null,dem=terrain?.pin.sha256??null;
  if(previous&&!vertical&&previous.basis.walkSha256===walkSha256&&previous.basis.demSha256===dem&&
    (previous.schemaVersion===1||previous.basis.networkReleaseId===releaseId&&previous.basis.graphSha256===graphSha256)){
    const sac=sacSummary(points,grades),passageRating=passagesRating(passages),rating=combinedExposure(sacRating(sac),passageRating);
    const metrics:ApproachMetrics={schemaVersion:2,distanceMetres,elevation:previous.elevation,steepnessStars:previous.steepnessStars,
      exposure:{rating,sac,passages:{rating:passageRating,kinds:[...new Set(passages.map(p=>p.kind))].sort()}},
      safetyStars:rating==='LOW'?3:rating==='MODERATE'?2:rating==='HIGH'?1:null,
      toblerSeconds:previous.toblerSeconds,passageSeconds:previous.schemaVersion===2?previous.passageSeconds:0,
      basis:{method:'SAC_PASSAGES_V1',demSourceId:terrain?.pin.sourceId??null,demSha256:dem,graphSha256,networkReleaseId:releaseId,walkSha256}};
    return {metrics,reused:previous.schemaVersion===2&&canonicalValue(metrics)===canonicalValue(previous)};
  }
  const failures=terrain?.failures()??0,heights=terrain?await terrain.heights(points):points.map(()=>null);
  if(terrain&&terrain.failures()>failures)throw new TerrainIncomplete('terrain reads incomplete');
  return {metrics:approachMetricsV2({walk,points,heights,grades,passages,distanceMetres,walkSha256,demSourceId:terrain?.pin.sourceId??null,
    demSha256:dem,graphSha256,networkReleaseId:releaseId}),reused:false};
}

export async function planApproachDerivations(graph:ReadonlyMap<string,RecordState>,terrain:TerrainSampler|undefined,only?:ReadonlySet<string>):Promise<DerivationPlan>{
  const records=new Map([...graph].map(([id,s])=>[id,s.record]));
  const changed=new Map<string,RecordState>(),entries=new Map<string,DerivationEntry>();
  const bySector=new Map<string,{state:RecordState;metrics:ApproachMetrics|undefined}[]>(),deferred=new Set<string>();
  // Geographic order (z12 tile of the walk's parking end, then id), so consecutive walks share terrain tiles in the cache.
  const where=(s:RecordState)=>{const p=approachPresentation(s.record,records)?.coordinates[0];if(!p)return '';
    const n=4096,x=Math.floor((p[0]+180)/360*n),r=p[1]*Math.PI/180,y=Math.floor((1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n);
    return `${String(x).padStart(4,'0')}:${String(y).padStart(4,'0')}`;};
  const order=[...graph.values()].filter(s=>s.record.kind==='APPROACH'&&!reviewedWalk(s.record)).map(s=>{let key='';try{key=where(s);}catch{}return {s,key};})
    .sort((a,b)=>a.key.localeCompare(b.key)||a.s.record.id.localeCompare(b.s.record.id)).map(({s})=>s);
  for(const state of order){
    const r=state.record;if(!active(state)||r.kind!=='APPROACH'||!r.sectorId||!active(graph.get(r.sectorId)))continue;
    let metrics:ApproachMetrics|undefined,reused=false,error:string|undefined;
    try{
      const presented=approachPresentation(r,records);
      if(presented&&presented.coordinates.length>=2&&approachLength(presented.coordinates)>0){
        // An approach named by an operator is measured again, also when its walk and terrain are unchanged.
        const v2=approachExposureV2(),previous=only?.has(r.id)?undefined:state.derivations?.approachMetrics;
        ({metrics,reused}=v2?await metricsV2For(r,records,presented.coordinates as ApproachCoordinate[],terrain,previous,v2):
          await metricsFor(presented.coordinates as ApproachCoordinate[],terrain,previous));
      }
    }catch(e){if(e instanceof TerrainIncomplete)deferred.add(r.sectorId);error=(e instanceof Error?e.message:String(e)).slice(0,300);}
    const list=bySector.get(r.sectorId)??[];list.push({state,metrics});bySector.set(r.sectorId,list);
    entries.set(r.id,{approachId:r.id,sectorId:r.sectorId,distanceMetres:metrics?Math.round(metrics.distanceMetres):null,steepnessStars:metrics?.steepnessStars??null,
      exposure:metrics?.exposure.rating??null,toblerSeconds:metrics?.toblerSeconds===null||!metrics?null:Math.round(metrics.toblerSeconds),
      preferred:null,tier:null,basis:null,changed:false,reused,...(error?{error}:{})});
  }
  for(const [sectorId,approaches] of [...bySector].sort((a,b)=>a[0].localeCompare(b[0]))){
    if(only&&!approaches.some(a=>only.has(a.state.record.id))&&!only.has(sectorId))continue;
    // A sector with an incompletely measured approach is decided next pass, all at once.
    if(deferred.has(sectorId)){for(const {state} of approaches){const entry=entries.get(state.record.id)!;entry.error??='deferred: terrain reads incomplete';}continue;}
    const candidates:PreferenceCandidate[]=approaches.map(({state,metrics})=>{
      // A person's correction counts only when it chooses something: preferred, or a tier. Rockdev's editor saves
      // {preferred:false, tier:null} with an approach (Outão, Praia da Califórnia), which ranks nothing.
      const r=state.record,corrected=state.corrections.approachPreference,person=Boolean(corrected&&(corrected.preferred||corrected.tier!==null));
      const stated=r.approachClassification?.preference.policy==='SOURCE_STATED'&&r.approachPreference?.preferred===true;
      // A legacy Rockdev value (no basis, no producer ranking behind it) is a person's choice when it chose something:
      // preferred, or a tier. The backfill's "preferred false, no tier" chose nothing, so it is derived.
      const legacyValue=r.approachPreference,legacy=!person&&!stated&&legacyValue!==undefined&&!legacyValue.basis&&!r.approachClassification&&
        (legacyValue.preferred||legacyValue.tier!==null);
      return {approachId:r.id,drawable:metrics!==undefined,endsOnSector:reaches(r.approachTerminal),
        fixed:person||legacy?{preferred:r.approachPreference?.preferred===true,tier:r.approachPreference?.tier??null}:null,
        sourceStated:stated,toblerSeconds:metrics?.toblerSeconds??null,exposure:metrics?.exposure.rating??'UNKNOWN',distanceMetres:metrics?.distanceMetres??null};
    });
    // Q4 (e7): with SAC exposure an unknown exposure ranks as moderate, so knowing more never makes a walk preferred.
    const decisions=new Map(decideSectorPreference(candidates,{unknownRanksModerate:Boolean(approachExposureV2())}).map(d=>[d.approachId,d]));
    for(const {state,metrics} of approaches){
      const r=state.record,decision=decisions.get(r.id)!,candidate=candidates.find(c=>c.approachId===r.id)!,entry=entries.get(r.id)!;
      Object.assign(entry,candidate.fixed?{preferred:candidate.fixed.preferred,tier:candidate.fixed.tier,basis:'PERSON'}:{preferred:decision.preferred,tier:decision.tier,basis:decision.basis});
      if(only&&!only.has(r.id)&&!only.has(sectorId))continue;
      if(entry.error)continue;
      const derivations={...state.derivations} as NonNullable<RecordState['derivations']>&{approachMetrics?:ApproachMetrics;approachPreference?:ClimbingRecord['approachPreference']};
      if(metrics)derivations.approachMetrics=metrics;else delete derivations.approachMetrics;
      if(!candidate.fixed){
        const previous=derivations.approachPreference,same=previous&&previous.preferred===decision.preferred&&previous.tier===decision.tier&&previous.basis===decision.basis;
        derivations.approachPreference=same?previous:{preferred:decision.preferred,tier:decision.tier,
          revision:Math.max(previous?.revision??0,r.approachPreference?.revision??0)+1,basis:decision.basis};
      }
      if(canonicalValue(derivations)===canonicalValue(state.derivations??{}))continue;
      try{
        const next:RecordState={...state,derivations};changed.set(r.id,{...next,record:resolveRecordState(next)});entry.changed=true;
      }catch(e){entry.error=(e instanceof Error?e.message:String(e)).slice(0,300);}
    }
  }
  return {changed,entries:[...entries.values()],deferred:[...deferred].sort()};
}
