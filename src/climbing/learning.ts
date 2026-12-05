import type {ClimbingRecord,EstablishmentEvidence} from './model.js';
import {mapAreaCoversPoint} from '../map/coverage.js';

export const LEARNING_POSITION_TOLERANCE_METRES=10;
export const MAXIMUM_AREA_LEARNING_RADIUS_METRES=5_000;
/** Stage promotion is evidence only when development is established. Explicit
 * negative decisions remain negative; potential leads do not become positives. */
export function stageLearningEvidence(stage:string,presence:string,uncertainty:number|null):boolean{
  return uncertainty!==null&&Number.isFinite(uncertainty)&&uncertainty>=0&&uncertainty<=LEARNING_POSITION_TOLERANCE_METRES&&
    presence==='PRESENT'&&stage==='DEVELOPMENT_ADVANCED';
}
export function stageLearningSql(alias:string):string{
  if(!/^[a-z_][a-z0-9_]*$/u.test(alias))throw Error('Invalid observation alias');
  return `(${alias}.method<>'PLACE_STAGE' OR (((${alias}.observation->>'horizontalUncertaintyMetres')::numeric BETWEEN 0 AND ${LEARNING_POSITION_TOLERANCE_METRES}) AND ((${alias}.presence='PRESENT' AND ${alias}.observation->>'lifecycle'='DEVELOPMENT_ADVANCED') OR (${alias}.presence='ABSENT' AND ${alias}.observation->>'lifecycle'='BUSTED'))))`;
}
export type LearningEligibility={eligible:true;evidence:EstablishmentEvidence}|{
  eligible:false;reason:'PENDING_REVIEW'|'NOT_PHYSICAL'|'NOT_ADVANCED'|'NO_INDEPENDENT_EVIDENCE'|'POSITION_UNRESOLVED'|'POSITION_APPROXIMATE'|'POSITION_CHANGED'|'WITHDRAWN_OR_ABSENT'};
/** Eligibility for an individual object label, not for all learning.
 * Same rule for guidebooks and development. Origin is provenance, not a gate.
 * Independence belongs to an observation: a scanner-discovered object can later
 * be confirmed by field work, but its prediction cannot confirm itself. */
type LearningSubject=Pick<ClimbingRecord,'kind'|'stage'|'spatial'|'establishment'>&{review?:ClimbingRecord['review']|undefined};
export function learningEligibility(record:LearningSubject):LearningEligibility{
  return physicalLearningEligibility(record,['BOULDER']);
}
export function cliffLearningEligibility(record:LearningSubject):LearningEligibility{
  return physicalLearningEligibility(record,['CLIFF']);
}
function physicalLearningEligibility(record:LearningSubject,kinds:readonly string[]):LearningEligibility{
  // Pending is not a label about the ground. Callers must not treat this as absence.
  if(record.review==='PENDING'||record.review==='MARKED_PENDING')return {eligible:false,reason:'PENDING_REVIEW'};
  if(!kinds.includes(record.kind))return {eligible:false,reason:'NOT_PHYSICAL'};
  if(record.stage!=='DEVELOPMENT_ADVANCED')return {eligible:false,reason:'NOT_ADVANCED'};
  if(!record.spatial.point)return {eligible:false,reason:'POSITION_UNRESOLVED'};
  if(record.spatial.precision!=='PRECISE'||record.spatial.horizontalUncertaintyMetres===null||
    record.spatial.horizontalUncertaintyMetres>LEARNING_POSITION_TOLERANCE_METRES)return {eligible:false,reason:'POSITION_APPROXIMATE'};
  const independent=record.establishment.filter(e=>e.independent&&!e.scannerDerived&&e.origin!=='SCANNER'&&!e.uncertain);
  if(!independent.length)return {eligible:false,reason:'NO_INDEPENDENT_EVIDENCE'};
  // An explicit independent absence wins until a later independent observation.
  const ordered=[...independent].sort((a,b)=>b.revision-a.revision||a.id.localeCompare(b.id));
  const current=ordered.find(e=>!e.withdrawn);
  if(!current||current.presence!=='PRESENT')return {eligible:false,reason:'WITHDRAWN_OR_ABSENT'};
  const point=current.position,shown=record.spatial.point.coordinates;
  if(!point||point.coordinates[0]!==shown[0]||point.coordinates[1]!==shown[1])return {eligible:false,reason:'POSITION_CHANGED'};
  if(current.horizontalUncertaintyMetres===null||current.horizontalUncertaintyMetres>LEARNING_POSITION_TOLERANCE_METRES)
    return {eligible:false,reason:'POSITION_APPROXIMATE'};
  return {eligible:true,evidence:current};
}

export type AreaLearningSupport={eligible:true;kind:'AREA_PRESENCE';evidence:EstablishmentEvidence;
  region:{type:'POSITION_UNCERTAINTY';point:NonNullable<ClimbingRecord['spatial']['point']>;radiusMetres:number}|
    {type:'STATED_AREA';polygon:NonNullable<EstablishmentEvidence['containingArea']>};
  confidenceLevel:number|null;meaning:'AT_LEAST_ONE_PRESENT';instanceLabels:'UNKNOWN'}|
  {eligible:false;reason:'PENDING_REVIEW'|'NOT_ESTABLISHED_PHYSICAL_PLACE'|'NO_CURRENT_INDEPENDENT_PRESENCE'|'NO_BOUNDED_AREA'|'AREA_TOO_BROAD'|'POSITION_SKETCH'};

/** A coarse location is a positive bag: some object in its supported area is a
 * climbing boulder. It never labels every candidate or the surrounding terrain.
 * The core carries geometry and uncertainty; a learner must check source
 * coverage and keep the entire area within one geographic evaluation partition. */
export function areaLearningSupport(record:LearningSubject):AreaLearningSupport{
  if(record.review==='PENDING'||record.review==='MARKED_PENDING')return {eligible:false,reason:'PENDING_REVIEW'};
  const area=['SECTOR','AREA'].includes(record.kind);
  if(!['BOULDER','SECTOR','AREA'].includes(record.kind)||record.stage!=='DEVELOPMENT_ADVANCED')
    return {eligible:false,reason:'NOT_ESTABLISHED_PHYSICAL_PLACE'};
  const observations=record.establishment.filter(e=>e.independent&&!e.scannerDerived&&e.origin!=='SCANNER'&&!e.uncertain&&!e.withdrawn)
    .sort((a,b)=>b.revision-a.revision||a.id.localeCompare(b.id));
  if(observations[0]?.presence!=='PRESENT')return {eligible:false,reason:'NO_CURRENT_INDEPENDENT_PRESENCE'};
  const contradiction=observations.find(e=>e.presence!=='PRESENT');let tooBroad=false,sketch=false;
  // Distinct current observations can supply different measurements. A newer
  // unlocated statement does not erase a still-current stated boundary. An
  // explicit later absence or unknown presence does invalidate earlier labels.
  for(const current of observations.filter(e=>e.presence==='PRESENT'&&(!contradiction||e.revision>contradiction.revision))){
    if(area&&(current.boulderingPresence!=='AT_LEAST_ONE'||!current.containingArea))continue;
    const common={eligible:true as const,kind:'AREA_PRESENCE' as const,evidence:current,confidenceLevel:current.confidenceLevel??null,
      meaning:'AT_LEAST_ONE_PRESENT' as const,instanceLabels:'UNKNOWN' as const};
    if(current.containingArea){
      let west=180,east=-180,south=90,north=-90;
      for(const ring of current.containingArea.coordinates)for(const [longitude,latitude] of ring){
        west=Math.min(west,longitude);east=Math.max(east,longitude);south=Math.min(south,latitude);north=Math.max(north,latitude);}
      const latitudeSpan=north-south,longitudeSpan=east-west,midLatitude=(north+south)/2;
      if(latitudeSpan*111_320>MAXIMUM_AREA_LEARNING_RADIUS_METRES*2||longitudeSpan>180||
        longitudeSpan*111_320*Math.cos(midLatitude*Math.PI/180)>MAXIMUM_AREA_LEARNING_RADIUS_METRES*2){tooBroad=true;continue;}
      // A sector's display marker may move within its stated area as the map is
      // grouped. A moved point outside that area cannot reuse its old label.
      if(record.spatial.point&&!mapAreaCoversPoint(current.containingArea,record.spatial.point.coordinates))continue;
      return {...common,region:{type:'STATED_AREA',polygon:current.containingArea}};
    }
    const point=current.position,shown=record.spatial.point,radius=current.horizontalUncertaintyMetres;
    if(!point||!shown||point.coordinates[0]!==shown.coordinates[0]||point.coordinates[1]!==shown.coordinates[1]||radius===null||radius<=0)continue;
    // A sketch arrangement says where a page was fitted, not where the rock is: the
    // bag would cover a kilometre of ground in which a boulder is present anyway.
    if(record.spatial.precision==='SKETCH'){sketch=true;continue;}
    if(radius>MAXIMUM_AREA_LEARNING_RADIUS_METRES){tooBroad=true;continue;}
    return {...common,region:{type:'POSITION_UNCERTAINTY',point,radiusMetres:radius}};
  }
  return {eligible:false,reason:sketch?'POSITION_SKETCH':tooBroad?'AREA_TOO_BROAD':'NO_BOUNDED_AREA'};
}

export function learningSupport(record:LearningSubject){
  return {object:learningEligibility(record),area:areaLearningSupport(record)};
}

/** Physical identity is resolved by the core before this feed is assembled. */
export function learningExamples(records:readonly ClimbingRecord[]){
  const latest=new Map<string,ClimbingRecord>();
  for(const record of records)if(!latest.has(record.id)||latest.get(record.id)!.revision<record.revision)latest.set(record.id,record);
  return [...latest.values()].flatMap(record=>{const result=learningEligibility(record);
    return result.eligible?[{placeId:record.id,recordRevision:record.revision,kind:record.kind,
      position:record.spatial.point!,evidenceId:result.evidence.id,evidenceRevision:result.evidence.revision,
      origin:result.evidence.origin}]:[];
  }).sort((a,b)=>a.placeId.localeCompare(b.placeId));
}
