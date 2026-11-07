import type {Pool} from 'pg';
import {z} from 'zod';
import {accessParentId,assertClimbingGraph,PARENT_KINDS} from '../../../dist/climbing/model.js';
import {RecordStateSchema,type RecordState} from '../../../dist/climbing/record-state.js';
import {canonicalHash} from './canonical-hash.js';

export type AccessParentMove={id:string;kind:'APPROACH'|'PARKING';name:string;from:string;to:string|null;sectorId:string;stage:string};
/** Approaches and parking lead to a sector and live beside it, under the
 * sector's area or region. Move every access record still parented by a sector
 * to that sector's nearest container, keeping the sector link it had through
 * its parent. Identities, source claims and human corrections are kept; a
 * correction of the moved field is updated so it does not undo the move. */
export function planAccessParents(current:ReadonlyMap<string,RecordState>){
  const changed=new Map<string,RecordState>(),moves:AccessParentMove[]=[];
  const lookup=(id:string)=>current.get(id)?.record;
  for(const [id,state] of current){
    const record=state.record;
    if(record.kind!=='APPROACH'&&record.kind!=='PARKING'||!record.parentId)continue;
    const parent=lookup(record.parentId);if(!parent)throw Error('Missing historical access parent: '+id);
    if(PARENT_KINDS[record.kind].includes(parent.kind))continue;
    if(parent.kind!=='SECTOR')throw Error('Unexpected access parent kind: '+id);
    const parentId=accessParentId(parent.id,lookup,record.kind),corrections={...state.corrections};
    const next={...record,parentId,revision:record.revision+1};
    if(Object.hasOwn(corrections,'parentId'))corrections.parentId=parentId;
    if(record.kind==='APPROACH'){next.sectorId=record.sectorId??parent.id;
      if(Object.hasOwn(corrections,'sectorId'))corrections.sectorId=next.sectorId;}
    else{next.sectorIds=[...new Set([...record.sectorIds,parent.id])].sort();
      if(Object.hasOwn(corrections,'sectorIds'))corrections.sectorIds=next.sectorIds;}
    // A move is not an access edit: saved component bases that were current stay current.
    if(next.access&&next.access.basisRevision===record.revision)next.access={...next.access,basisRevision:next.revision};
    changed.set(id,{...state,record:next,corrections});
    moves.push({id,kind:record.kind,name:record.name,from:record.parentId,to:parentId,sectorId:parent.id,stage:record.stage});
  }
  assertClimbingGraph([...new Map([...current,...changed]).values()].map(s=>s.record));
  return {changed,moves:moves.sort((a,b)=>a.id.localeCompare(b.id))};
}

/** Preview without a digest; apply with the previewed plan digest. The plan is
 * bound to the record revisions it saw, so a changed graph needs a new preview. */
export async function repairAccessParents(pool:Pool,mutationId:string,expectedSha256?:string){
  z.string().uuid().parse(mutationId);
  if(expectedSha256)z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedSha256);
  const actor='service:rockexplorer:access-parent-repair',decisionId='user:access-beside-sector-20261107',db=await pool.connect();
  try{
    await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='60s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await db.query('SELECT response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(prior){if(expectedSha256&&prior.response.planSha256!==expectedSha256)throw Error('Access parent repair identity already used');
      await db.query('COMMIT');return {...prior.response,replayed:true};}
    const rows=(await db.query('SELECT state FROM climbing.records ORDER BY id LIMIT 50001')).rows;
    if(rows.length>50_000)throw Error('Access parent repair exceeds its graph bound');
    const current=new Map(rows.map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state] as const;}));
    const plan=planAccessParents(current);
    const planSha256=canonicalHash({moves:plan.moves,revisions:[...plan.changed].map(([id,state])=>[id,state.record.revision])});
    const response={mutationId,planSha256,moves:plan.moves,applied:Boolean(expectedSha256),replayed:false};
    if(!expectedSha256){await db.query('ROLLBACK');return response;}
    if(planSha256!==expectedSha256)throw Error('Access parent repair snapshot changed; preview again');
    for(const [id,state] of plan.changed){
      const updated=await db.query('UPDATE climbing.records SET revision=$2,state=$3,updated_at=clock_timestamp() WHERE id=$1 AND revision=$4',
        [id,state.record.revision,JSON.stringify(state),state.record.revision-1]);
      if(updated.rowCount!==1)throw Error('Access parent repair record changed; preview again');
      await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,'EDIT',$3,$4,$5,$6)`,[id,state.record.revision,actor,decisionId,mutationId,JSON.stringify(state)]);
    }
    const request={operation:'REPAIR_ACCESS_PARENTS',algorithm:1,planSha256};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
