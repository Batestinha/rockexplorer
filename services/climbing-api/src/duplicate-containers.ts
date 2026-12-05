import type {RecordState} from '../../../dist/climbing/record-state.js';
import {ClimbRulesRefusal,isClimbSourceContribution,type RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';

/** Refuses a delivery by a named identity rule: one log line with the ids (a refusal used to leave no owner log line),
 * then a 422 climb_rules_refused naming the rule, which Rockingest holds instead of retrying. */
export function refuseDelivery(payload:Pick<RockSuiteClimbDelivery,'sourceId'|'climbId'|'revision'>,reason:string,detail:Record<string,unknown>):never{
  console.error(JSON.stringify({event:'climbing-delivery-refused',reason,sourceId:payload.sourceId,climbId:payload.climbId,revision:payload.revision,...detail}));
  throw new ClimbRulesRefusal(reason);
}

/** A delivery may not create a second copy of a place its source already has (e7 2026-11-21, after Serra da Freita's rev-3
 * climbs re-identified their whole context: a new region, area, sector, parking and walks beside the live ones). The owner
 * is the last line for any producer, so this is checked here as well as in Rockingest's assembler:
 * - a NEW region, area or sector with the same name (normalised) under the same parent as a live one of the same kind
 *   that holds this source;
 * - a NEW parking with the same name within DUPLICATE_PARKING_METRES of a live parking that holds this source;
 * - a NEW cliff or boulder with the same real name (not "Unnamed …") under the same parent within DUPLICATE_ROCK_METRES of a
 *   live one holding this source (Cabo's Placa Deitada, 2026-11-21).
 * "New" includes an ARCHIVED twin the delivery brings back (a legacy subject alias still names it). A re-identified chain is
 * caught at its topmost new container (its parent is the existing one). A container this delivery retires (its contribution
 * withdrawn, so it no longer holds the source, or archived) is a replacement, not a duplicate.
 * The refusal is a named delivery rule (422 duplicate_container_same_source): Rockingest holds the climb instead of
 * re-assembling it in a loop, and no record shape changes, so no reader has to move first. */
export const DUPLICATE_PARKING_METRES=100,DUPLICATE_ROCK_METRES=50;
const CONTAINERS=new Set(['REGION','AREA','SECTOR','PARKING','CLIFF','BOULDER']),ROCKS=new Set(['CLIFF','BOULDER']);
/** Case, accents, spaces and punctuation do not make a different place ("Delta Idoia" = "Delta Idóia"); a prime does
 * ("Boulder I'" is not "Boulder I"). */
export function placeNameKey(name:string):string{
  return name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[’′ʼ`´]/gu,"'").replace(/[^\p{L}\p{N}']/gu,'');
}
/** A name the owner or a producer wrote for "no name stated": never evidence that two rocks are one. */
export function placeholderPlaceName(key:string):boolean{return /^(unnamed|unassigned|semnome)/u.test(key);}
function holdsSource(state:RecordState,sourceId:string):boolean{
  return state.record.sources.some(s=>s.sourceId===sourceId)||
    state.contributions.some(c=>!c.withdrawn&&isClimbSourceContribution(c.key,sourceId,c.fields));
}
/** A delivered alias another record owns is a producer identity error (422 delivered_alias_owned_elsewhere, held), unless
 * the alias reached that record after the producer read the owner (e7 2026-11-21): created, or its record the target of a
 * MERGE, after the assembly completed less a 10-minute margin for the read before it. Such a race is still a 409, "owner
 * changed, re-read and re-assemble". Moves keep the alias row's created_at, so a merge is read from its change. */
export const ALIAS_RACE_MARGIN_MS=10*60_000;
export function aliasCollisionIsRace(input:{assemblyCompletedAt:string;aliasCreatedAt:Date|string|null;ownerMergedAt:Date|string|null}):boolean{
  const since=Date.parse(input.assemblyCompletedAt)-ALIAS_RACE_MARGIN_MS;if(!Number.isFinite(since))return false;
  const at=(value:Date|string|null)=>value===null?-Infinity:new Date(value).getTime();
  return at(input.aliasCreatedAt)>since||at(input.ownerMergedAt)>since;
}
type Coordinate=readonly [number,number,...number[]];
function metres(a:Coordinate,b:Coordinate):number{
  const k=Math.PI/180,x=(b[0]-a[0])*k*Math.cos((a[1]+b[1])/2*k),y=(b[1]-a[1])*k;
  return Math.hypot(x,y)*6371008.8;
}
export type DuplicateContainer={id:string;existingId:string;kind:string;name:string;existingName:string};
export function duplicateContainerSameSource(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>,
  sourceId:string,provisionalCliffId?:string):DuplicateContainer|undefined{
  const created=[...changed].filter(([id,state])=>CONTAINERS.has(state.record.kind)&&state.record.stage!=='ARCHIVED'&&
    (!current.has(id)||current.get(id)!.record.stage==='ARCHIVED'));
  if(!created.length)return undefined;
  for(const [id,state] of created){
    const r=state.record,key=placeNameKey(r.name);if(!key||ROCKS.has(r.kind)&&placeholderPlaceName(key))continue;
    for(const [otherId,before] of current){
      if(otherId===id||before.record.kind!==r.kind)continue;
      // The existing place as this delivery leaves it.
      const other=changed.get(otherId)??before,o=other.record;
      if(o.stage==='ARCHIVED'||placeNameKey(o.name)!==key||!holdsSource(other,sourceId))continue;
      if(r.kind!=='PARKING'&&(o.parentId??null)!==(r.parentId??null))continue;
      // A provisional unpinned cliff cannot establish a second, same-source same-name cliff in the same sector.
      if((r.kind!=='CLIFF'||id!==provisionalCliffId)&&(r.kind==='PARKING'||ROCKS.has(r.kind))){
        const a=r.spatial.point?.coordinates,b=o.spatial.point?.coordinates;
        if(!a||!b||metres(a,b)>(r.kind==='PARKING'?DUPLICATE_PARKING_METRES:DUPLICATE_ROCK_METRES))continue;
      }
      return {id,existingId:otherId,kind:r.kind,name:r.name,existingName:o.name};
    }
  }
  return undefined;
}
