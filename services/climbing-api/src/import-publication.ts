import {PARENT_KINDS,type ClimbingRecord} from '../../../dist/climbing/model.js';
import type {RecordState} from '../../../dist/climbing/record-state.js';
import {evaluateImportPolicy} from './import-policy.js';

const SOURCE_KEYS=['climbing_ingest:','source_topology:','source_context:','source_access:','source_whereabouts:'];
const physical=new Set(['BOULDER','LOW_CLIFF','CLIFF','CLIMBING_FACILITY']);
const containers=new Set(['REGION','AREA','SECTOR']);

/** Select publication from the children up. Source facts may arrive in any order;
 * an empty source container is evidence, not a published climbing record. This
 * runs over the proposed graph before the store commits its records and aliases
 * together. It never waits for unrelated siblings, route descriptions or grades.
 * A missing position remains unknown: it does not prevent a place being listed.
 */
export function planImportPublication(states:ReadonlyMap<string,RecordState>):ReadonlySet<string>{
  const active=new Map([...states].filter(([,s])=>s.record.stage!=='ARCHIVED'));
  const {held}=evaluateImportPolicy(states);
  const published=new Set<string>();
  const chain=(record:ClimbingRecord):string[]|null=>{
    const ids:string[]=[],seen=new Set<string>();let current:ClimbingRecord|undefined=record;
    while(current){
      if(seen.has(current.id))return null;
      seen.add(current.id);ids.push(current.id);
      if(!current.parentId){
        // The store completes missing organizational ancestors atomically. A
        // physical place or climb, however, must already have its immediate home.
        return ['BOULDER','LOW_CLIFF','CLIFF','ROUTE','PITCH','PROBLEM'].includes(current.kind)?null:ids;
      }
      const parent:ClimbingRecord|undefined=active.get(current.parentId)?.record;
      if(!parent||!PARENT_KINDS[current.kind].includes(parent.kind))return null;
      current=parent;
    }
    return ids;
  };
  const include=(record:ClimbingRecord,existingBranch=false)=>{
    const ids=chain(record);if(!ids)return false;
    // Access/context may accompany a climbing branch, but cannot bootstrap an
    // otherwise empty region, area or sector of its own.
    if(existingBranch&&ids.some(id=>containers.has(active.get(id)!.record.kind)&&!published.has(id)))return false;
    for(const id of ids)published.add(id);return true;
  };
  for(const state of active.values()){
    const r=state.record;
    const independent=state.createdByHuman||Object.keys(state.corrections).some(key=>key!=='visibility')||
      state.contributions.some(c=>!c.withdrawn&&!SOURCE_KEYS.some(prefix=>c.key.startsWith(prefix)));
    // Some guides name individual routes directly under a sector. That supported
    // hierarchy is already a climbing place; do not invent a cliff to publish it.
    if(independent||physical.has(r.kind)||r.kind==='ROUTE'&&active.get(r.parentId??'')?.record.kind==='SECTOR')include(r);
  }
  // Climbs and supporting access/context join a published branch. Iterate for
  // route pitches and access segments, whose dependencies can arrive in any order.
  let changed=true;
  while(changed){
    changed=false;
    for(const {record:r} of active.values()){
      if(published.has(r.id)||containers.has(r.kind)||physical.has(r.kind))continue;
      let ready=false;
      if(r.kind==='PROBLEM')ready=Boolean(r.parentId&&published.has(r.parentId)&&['BOULDER','LOW_CLIFF'].includes(active.get(r.parentId)!.record.kind));
      else if(r.kind==='ROUTE'||r.kind==='PITCH')ready=Boolean(r.parentId&&published.has(r.parentId));
      else if(r.kind==='PARKING')ready=!held.has(r.id)&&r.sectorIds.some(id=>published.has(id));
      else if(r.kind==='APPROACH')ready=Boolean(r.sectorId&&published.has(r.sectorId))&&(!r.parkingId||published.has(r.parkingId));
      else if(r.kind==='PATH_SEGMENT')ready=[...active.values()].some(({record})=>published.has(record.id)&&record.segmentIds.includes(r.id));
      else ready=Boolean(r.parentId&&published.has(r.parentId));
      if(ready&&include(r,true))changed=true;
    }
  }
  return published;
}
