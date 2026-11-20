import {approachDistanceCharacteristic,type CharacteristicKey} from './characteristics.js';
import type {ApproachMetrics,ClimbingRecord} from './model.js';

type Stars=1|2|3;
export type ApproachDerivedCharacteristic=
  |{key:'APPROACH_DISTANCE';valueSchemaVersion:1;resolution:'DERIVED';value:{distanceMetres:number;stars:Stars}}
  |{key:'APPROACH_STEEPNESS';valueSchemaVersion:1;resolution:'DERIVED';value:{stars:Stars}}
  |{key:'APPROACH_SAFETY';valueSchemaVersion:1;resolution:'DERIVED';value:{stars:Stars}};
export type ApproachDerived={
  /** The distance shown: a source-stated one, then the owner's measurement of the stored walk, then the producer's
   * estimate, then the drawn line (when the caller has it). */
  distanceMetres:number|null;
  /** Shown beside the record's own characteristics; a person's or the source's value always wins. */
  characteristics:ApproachDerivedCharacteristic[];
  /** The keys the owner computed from the walk and the pinned terrain, labelled "Computed". A distance from the producer's
   * estimate or the drawn line is derived too, but not computed from the terrain. */
  computed:ReadonlySet<CharacteristicKey>;
  /** The owner's walking time (Tobler, exposure-weighted) and climb, when the terrain was read. */
  walk:{seconds:number|null;ascentMetres:number|null;descentMetres:number|null}|null;
};
const NONE:ApproachDerived={distanceMetres:null,characteristics:[],computed:new Set(),walk:null};

/** What a person sees for an approach (approach derivations, 2026-11-19/20): one function for the explorer item, the
 * approach's own record view and every access card on its sector, so they all show the same values and label the same
 * ones "Computed". */
export function approachDerived(r:Pick<ClimbingRecord,'kind'|'characteristics'|'approachClassification'|'approachMetrics'>,lineMetres:number|null=null):ApproachDerived{
  if(r.kind!=='APPROACH')return NONE;
  const classification=r.approachClassification,metrics:ApproachMetrics|undefined=r.approachMetrics;
  const statedDistance=classification?.distance.basis==='SOURCE_STATED';
  const distance=statedDistance?classification!.distance.metres:metrics?metrics.distanceMetres:classification?classification.distance.metres:lineMetres;
  const own=new Set(r.characteristics.map(c=>c.key)),characteristics:ApproachDerivedCharacteristic[]=[],computed=new Set<CharacteristicKey>();
  if(distance&&distance>0&&distance<=100_000){
    const producerStars=classification&&(statedDistance||!metrics)?classification.distance.stars:null;
    characteristics.push({key:'APPROACH_DISTANCE',valueSchemaVersion:1,resolution:'DERIVED',
      value:producerStars?{distanceMetres:distance,stars:producerStars}:approachDistanceCharacteristic(distance)});
    if(metrics&&!statedDistance)computed.add('APPROACH_DISTANCE');
  }
  // Steepness and safety: a person's or the source's value (a DIRECT characteristic, or a producer rating other than
  // UNKNOWN) wins; otherwise the owner's terrain-derived stars.
  if(metrics?.steepnessStars&&!own.has('APPROACH_STEEPNESS')&&(classification?.steepness.rating??'UNKNOWN')==='UNKNOWN'){
    characteristics.push({key:'APPROACH_STEEPNESS',valueSchemaVersion:1,resolution:'DERIVED',value:{stars:metrics.steepnessStars}});computed.add('APPROACH_STEEPNESS');}
  if(metrics?.safetyStars&&!own.has('APPROACH_SAFETY')&&(classification?.exposure.rating??'UNKNOWN')==='UNKNOWN'){
    characteristics.push({key:'APPROACH_SAFETY',valueSchemaVersion:1,resolution:'DERIVED',value:{stars:metrics.safetyStars}});computed.add('APPROACH_SAFETY');}
  const complete=metrics&&metrics.elevation.status!=='UNAVAILABLE';
  return {distanceMetres:distance&&distance>0?distance:null,characteristics,computed,
    // v2 metrics (2.8.0) leave vertical passages out of the walking time and give their allowance separately: the time shown
    // is both, so a walk with a rappel is not shown as shorter than it is.
    walk:complete?{seconds:metrics.toblerSeconds===null?null:metrics.toblerSeconds+(metrics.schemaVersion===2?metrics.passageSeconds:0),
      ascentMetres:metrics.elevation.ascentMetres,descentMetres:metrics.elevation.descentMetres}:null};
}
/** The record's own characteristics (DIRECT) followed by the derived ones, as ClimbingInformation reads them. */
export function approachDisplayCharacteristics(r:Pick<ClimbingRecord,'kind'|'characteristics'|'approachClassification'|'approachMetrics'>,lineMetres:number|null=null){
  const derived=approachDerived(r,lineMetres);
  return {characteristics:[...r.characteristics.map(value=>({...value,resolution:'DIRECT' as const})),...derived.characteristics],computed:derived.computed,walk:derived.walk,
    distanceMetres:derived.distanceMetres};
}
