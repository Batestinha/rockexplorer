import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';

/** CLIMBING_APPROACH_ROCKS lets approaches name the rocks they reach (`rockIds`, core 2.10.0; e7 2026-11-21, Espinhaço's
 * "Acesso Baieta" → rock Baieta). Readers before 2.10.0 refuse the field (strict records): RockDB, Rockdev (replica, editor,
 * saved offline vaults) and Rockingest's assembler bundle. Off, no write gives an approach new or changed rocks: a delivery
 * carrying them is refused (422 approach_rocks_disabled) before any proof, and every other write path in persistGraph (409). */
export function approachRocksEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_APPROACH_ROCKS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_APPROACH_ROCKS must be off, or on:readers-checked:<who/when> after the readers check');
}
let enabled=false;
/** Read the flag once per process (API and operator alike), before any write. */
export function applyApproachRocks(env:NodeJS.ProcessEnv):boolean{enabled=approachRocksEnabled(env);return enabled;}
export const approachRocksAllowed=()=>enabled;
/** The first record a write would give new or changed rocks, or undefined. Unchanged rocks always pass. */
export function rocksWrite(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):string|undefined{
  for(const [id,state] of changed){const next=state.record.rockIds??[];if(!next.length)continue;
    if(canonicalValue(next)!==canonicalValue(current.get(id)?.record.rockIds??[]))return id;}
  return undefined;
}
/** The first approach whose rocks, as the write leaves the graph, are not live rocks of its own sector (a delivery is refused
 * 422 approach_rock_outside_sector instead of the graph check's 409, which a producer would retry). Archived rocks are history. */
export function approachRockScope(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):{approachId:string;rockId:string}|undefined{
  const after=(id:string)=>(changed.get(id)??current.get(id))?.record;
  for(const state of changed.values()){const approach=state.record;
    if(approach.kind!=='APPROACH'||approach.stage==='ARCHIVED'||!approach.rockIds?.length)continue;
    for(const rockId of approach.rockIds){const rock=after(rockId);
      if(!rock||!['BOULDER','CLIFF'].includes(rock.kind)||rock.stage!=='ARCHIVED'&&rock.parentId!==approach.sectorId)return {approachId:approach.id,rockId};}
  }
  return undefined;
}
