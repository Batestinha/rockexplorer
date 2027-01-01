import {fieldVerification} from './unverified.js';
import type {ClimbingRecord} from './model.js';
import {isClimb} from './roped-model.js';

/** "Por localizar" (2.9.0; e7's ruling for a guide's "Por Localizar/Documentar" list, 2026-11-21): nothing places the record
 * on the map, so every app says so instead of leaving it looking located. Nothing here invents a point.
 * - A climb is placed by its own stated point (precision other than UNKNOWN) or by its rock: the first BOULDER or CLIFF up
 *   its parents, itself placed. A sector-owned climb (no rock) without a point of its own is unlocated.
 * - A path segment is placed by its own line. It cannot place a container.
 * - A rock, parking or other place is placed by its own point or outline.
 * - A container (REGION, AREA, SECTOR, SEARCH_AREA) by its own point or outline, or by any placed descendant that is not
 *   archived. */
const CONTAINERS=new Set(['REGION','AREA','SECTOR','SEARCH_AREA']);
const ROCKS=new Set(['BOULDER','CLIFF']);
const own=(r:Pick<ClimbingRecord,'spatial'>)=>Boolean(r.spatial.footprint||r.spatial.point);
const stated=(r:Pick<ClimbingRecord,'spatial'>)=>Boolean(r.spatial.footprint||r.spatial.point&&r.spatial.precision!=='UNKNOWN');

/** The owner's answer over its whole graph. `children` lists each record's direct children (archived ones may be included;
 * they never place anything). `memo` is shared across calls on one graph. */
export function recordUnlocated(id:string,records:ReadonlyMap<string,ClimbingRecord>,children:ReadonlyMap<string,readonly string[]>,
  memo:Map<string,boolean>=new Map()):boolean{
  const placed=(recordId:string,seen:Set<string>):boolean=>{
    const known=memo.get(recordId);if(known!==undefined)return !known;
    const r=records.get(recordId);if(!r||seen.has(recordId))return false;seen.add(recordId);
    let result:boolean;
    if(r.stage==='ARCHIVED')result=false;
    else if(r.kind==='PATH_SEGMENT')result=(r.line?.coordinates.length??0)>=2;
    else if(isClimb(r.kind)){
      result=stated(r);
      // Up the parents to the first rock (a pitch sits on its route, the route on its rock).
      for(let parent=r.parentId&&!fieldVerification(r,'climb','rockId')?records.get(r.parentId):undefined,steps=0;!result&&parent&&steps<8;parent=parent.parentId?records.get(parent.parentId):undefined,steps++){
        if(ROCKS.has(parent.kind)){result=parent.stage!=='ARCHIVED'&&own(parent);break;}
        if(!isClimb(parent.kind))break;
      }
    }else if(CONTAINERS.has(r.kind))result=own(r)||(children.get(recordId)??[]).some(child=>
      !['PATH_SEGMENT','PARKING','APPROACH'].includes(records.get(child)?.kind??'')&&placed(child,seen));
    else result=own(r);
    memo.set(recordId,!result);return result;
  };
  return !placed(id,new Set());
}

/** What an app can tell from one record when the owner did not say (older owner, or its view flag off): a sector-owned
 * climb with no point of its own, or a rock or parking with no point or outline. A container is left unmarked here: its
 * placement depends on its descendants, which only the owner sees whole. */
export function recordUnlocatedLocally(r:Pick<ClimbingRecord,'kind'|'spatial'|'climb'|'stage'|'verification'> & Partial<Pick<ClimbingRecord,'line'>>):boolean{
  if(r.stage==='ARCHIVED'||CONTAINERS.has(r.kind))return false;
  if(r.kind==='PATH_SEGMENT')return (r.line?.coordinates.length??0)<2;
  if(isClimb(r.kind))return !stated(r)&&(!r.climb?.rockId||Boolean(fieldVerification(r,'climb','rockId')));
  return !own(r);
}
