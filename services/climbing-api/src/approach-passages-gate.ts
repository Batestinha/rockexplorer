import {isClimb} from '../../../dist/climbing/roped-model.js';
import {canonicalValue,type RecordState} from '../../../dist/climbing/record-state.js';

/** CLIMBING_APPROACH_PASSAGES lets records carry technical passages (`approachPassages`, core 2.8.0; user 2026-11-20: rappels,
 * via ferratas and climbing passages raise exposure). Readers before 2.8.0 refuse that field: RockDB, Rockdev (replica,
 * editor, saved offline vaults) and Rockingest's assembler bundle, which parses owner snapshots strictly. Rockdev web must
 * have been live a few days. Off, no write gives a record new or changed passages: a delivery carrying them is refused
 * (422 approach_passages_disabled) before any proof, and every other write path is refused in persistGraph (409). */
export function approachPassagesEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_APPROACH_PASSAGES??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_APPROACH_PASSAGES must be off, or on:readers-checked:<who/when> after the readers check');
}
let enabled=false;
/** Read the flag once per process (API and operator alike), before any write. */
export function applyApproachPassages(env:NodeJS.ProcessEnv):boolean{enabled=approachPassagesEnabled(env);return enabled;}
export const approachPassagesAllowed=()=>enabled;
/** The first record a write would give new or changed passages, or undefined. Unchanged passages always pass. */
/** A passage's climbs (2.8.2 climbIds: "Para as vias 1 e 2 … rapel") are climbs of the approach's own sector. Checked on
 * every write against the graph as it will be, so a delivery, an edit or a later move of a climb cannot break it unseen.
 * Returns the first approach whose passages name something else. */
export function passageClimbScope(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):string|undefined{
  const after=(id:string)=>(changed.get(id)??current.get(id))?.record;
  const approaches=new Set([...changed.values()].filter(s=>s.record.kind==='APPROACH'&&s.record.approachPassages?.some(p=>p.climbIds?.length)).map(s=>s.record.id));
  // A climb that moved sector, or an approach that did: re-check every approach naming it.
  const moved=new Set([...changed.keys()].filter(id=>{const c=current.get(id)?.record,n=changed.get(id)!.record;
    return isClimb(n.kind)&&(c?.climb?.sectorId??null)!==(n.climb?.sectorId??null);}));
  if(moved.size)for(const state of current.values())if(state.record.kind==='APPROACH'&&state.record.approachPassages?.some(p=>p.climbIds?.some(id=>moved.has(id))))approaches.add(state.record.id);
  for(const id of approaches){const approach=after(id);if(!approach||approach.stage==='ARCHIVED')continue;
    for(const passage of approach.approachPassages??[])for(const climbId of passage.climbIds??[]){
      const climb=after(climbId);
      if(!climb||!isClimb(climb.kind)||climb.stage==='ARCHIVED'||!approach.sectorId||climb.climb?.sectorId!==approach.sectorId)return id;
    }}
  return undefined;
}
export function passagesWrite(current:ReadonlyMap<string,RecordState>,changed:ReadonlyMap<string,RecordState>):string|undefined{
  for(const [id,next] of changed){
    const after=next.record.approachPassages??[],before=current.get(id)?.record.approachPassages??[];
    if(after.length&&canonicalValue(after)!==canonicalValue(before))return id;
  }
  return undefined;
}
