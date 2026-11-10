import type {Pool} from 'pg';
import {RecordStateSchema,canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** A position the owner itself froze as a correction must not outlive the source that stated it.
 *
 * On 2026-11-06 the climbing-core migration copied positions into corrections.spatial; a later source repair withdrew
 * some of them (a parking guessed from a sketch's georeference, in a residential garden), but a correction outranks
 * contributions, so the guess survived. This finds every correction of `spatial` that no person made (its revision
 * was written by a migration or service actor), on a record no person created, while no current source contribution
 * states a point; apply resets that one field so the record resolves from its sources again (UNKNOWN, held private as
 * the import policy decides). People's corrections are never touched. Preview writes nothing. */
const NON_HUMAN=/^(migration|service|system)[:-]/u;
export type UnbackedCorrection={id:string;kind:string;name:string;correctedBy:string;point:unknown;after:{precision:string;stage:string;visibility:string;point:unknown}};

export async function unbackedSpatialCorrections(pool:Pool):Promise<{state:RecordState;finding:UnbackedCorrection}[]>{
  const rows=(await pool.query(`SELECT state FROM climbing.records WHERE state->'corrections' ? 'spatial'
    AND NOT (state->>'createdByHuman')::boolean AND state->'record'->>'stage'<>'ARCHIVED' ORDER BY id`)).rows;
  const result:{state:RecordState;finding:UnbackedCorrection}[]=[];
  for(const row of rows){
    const state=RecordStateSchema.parse(row.state),corrected=state.corrections.spatial;
    if(!corrected?.point)continue;
    if(state.contributions.some(c=>!c.withdrawn&&c.fields.spatial.point))continue;
    // Who wrote the correction as it stands: the first revision that carried it.
    const history=(await pool.query<{actor:string;state:RecordState}>(`SELECT actor,state FROM climbing.changes WHERE record_id=$1 ORDER BY sequence`,[state.record.id])).rows;
    const first=history.find(change=>canonicalValue(change.state.corrections?.spatial)===canonicalValue(corrected));
    if(!first||!NON_HUMAN.test(first.actor))continue;
    const {spatial:_dropped,...corrections}=state.corrections,after=resolveRecordState({...state,corrections});
    result.push({state,finding:{id:state.record.id,kind:state.record.kind,name:state.record.name,correctedBy:first.actor,point:corrected.point,
      after:{precision:after.spatial.precision,stage:after.stage,visibility:after.visibility,point:after.spatial.point}}});
  }
  return result;
}

export async function repairUnbackedCorrections(pool:Pool,mode:'preview'|'apply',mutationId:string){
  const found=await unbackedSpatialCorrections(pool);
  if(mode==='preview')return {mode,count:found.length,records:found.map(f=>f.finding)};
  const store=new ClimbingStore(pool),actor={id:'service:rockexplorer:repair-unbacked-corrections',decisionId:'operator:'+mutationId};
  const applied:string[]=[];
  for(const {state} of found){
    const h=canonicalHash([mutationId,state.record.id]),perRecord=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
    await store.edit(actor,state.record.id,{mutationId:perRecord,expectedRevision:state.record.revision,patch:{},reset:['spatial']});
    applied.push(state.record.id);
  }
  return {mode,count:applied.length,records:found.map(f=>f.finding)};
}
