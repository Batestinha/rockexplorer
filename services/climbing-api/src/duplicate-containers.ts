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
 * - a NEW parking with the same name within DUPLICATE_PARKING_METRES of a live parking that holds this source.
 * A re-identified chain is caught at its topmost new container (its parent is the existing one). A container this delivery
 * retires (its contribution withdrawn, so it no longer holds the source, or archived) is a replacement, not a duplicate.
 * The refusal is a named delivery rule (422 duplicate_container_same_source): Rockingest holds the climb instead of
 * re-assembling it in a loop, and no record shape changes, so no reader has to move first. */
export const DUPLICATE_PARKING_METRES=100;
const CONTAINERS=new Set(['REGION','AREA','SECTOR','PARKING']);
/** Case, accents, spaces and punctuation do not make a different place ("Delta Idoia" = "Delta Idóia"). */
export function placeNameKey(name:string):string{
  return name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
}
function holdsSource(state:RecordState,sourceId:string):boolean{
  return state.record.sources.some(s=>s.sourceId===sourceId)||
    state.contributions.some(c=>!c.withdrawn&&isClimbSourceContribution(c.key,sourceId,c.fields));
}
type Coordinate=readonly [number,number,...number[]];
function metres(a:Coordinate,b:Coordinate):number{
  const k=Math.PI/180,x=(b[0]-a[0])*k*Math.cos((a[1]+b[1])/2*k),y=(b[1]-a[1])*k;
  return Math.hypot(x,y)*6371008.8;
}
export type DuplicateContainer={id:string;existingId:string;kind:string;name:string;existingName:string};
export function duplicateContainerSameSource(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>,
  sourceId:string):DuplicateContainer|undefined{
  const created=[...changed].filter(([id,state])=>!current.has(id)&&CONTAINERS.has(state.record.kind)&&state.record.stage!=='ARCHIVED');
  if(!created.length)return undefined;
  for(const [id,state] of created){
    const r=state.record,key=placeNameKey(r.name);if(!key)continue;
    for(const [otherId,before] of current){
      if(otherId===id||before.record.kind!==r.kind)continue;
      // The existing place as this delivery leaves it.
      const other=changed.get(otherId)??before,o=other.record;
      if(o.stage==='ARCHIVED'||placeNameKey(o.name)!==key||!holdsSource(other,sourceId))continue;
      if(r.kind==='PARKING'){
        const a=r.spatial.point?.coordinates,b=o.spatial.point?.coordinates;
        if(!a||!b||metres(a,b)>DUPLICATE_PARKING_METRES)continue;
      }else if((o.parentId??null)!==(r.parentId??null))continue;
      return {id,existingId:otherId,kind:r.kind,name:r.name,existingName:o.name};
    }
  }
  return undefined;
}
