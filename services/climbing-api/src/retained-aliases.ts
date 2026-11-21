import type {RecordState} from '../../../dist/climbing/record-state.js';
import {isClimbSourceContribution} from '../../../dist/climbing/climb-delivery.js';

/** CLIMBING_SNAPSHOT_RETAINED_ALIASES (2.8.4, e7 2026-11-21): the assembly snapshot also lists the aliases of records this
 * source once contributed and no longer does (every contribution withdrawn, typically archived). Their content-keyed
 * aliases (`source_access:<sha256>`) carry no source id, so the alias list missed them and Rockingest could not see that an
 * alias it was about to deliver already belonged to one (Serra da Freita's PARKING e7478e70, 2026-11-21).
 * The pairs keep the list's shape ([alias, recordId]), but such a record is not in `records`, which no snapshot showed
 * before: Rockingest (its Python readers and its strict assembler bundle) must accept an alias whose record is absent
 * before this is turned on. Off (the default), the snapshot is byte-identical to before. */
export function snapshotRetainedAliasesEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_SNAPSHOT_RETAINED_ALIASES??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_SNAPSHOT_RETAINED_ALIASES must be off, or on:readers-checked:<who/when> once Rockingest accepts aliases of absent records');
}
let enabled=false;
export function applySnapshotRetainedAliases(env:NodeJS.ProcessEnv){enabled=snapshotRetainedAliasesEnabled(env);return enabled;}
export function setSnapshotRetainedAliases(value:boolean){enabled=value;}
export function snapshotRetainedAliasesOn(){return enabled;}

/** The aliases of records outside the snapshot that hold a contribution of this source, withdrawn or not, sorted. */
export function retainedSourceAliases(states:ReadonlyMap<string,RecordState>,aliases:ReadonlyMap<string,string>,
  selected:ReadonlySet<string>,sourceId:string):[string,string][]{
  const retained=new Set<string>();
  for(const [id,state] of states)if(!selected.has(id)&&state.contributions.some(c=>isClimbSourceContribution(c.key,sourceId,c.fields)))retained.add(id);
  if(!retained.size)return [];
  return [...aliases].filter(([,id])=>retained.has(id)).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
}
