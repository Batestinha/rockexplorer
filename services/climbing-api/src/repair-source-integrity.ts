import type {Pool} from 'pg';
import {z} from 'zod';
import {RecordStateSchema} from '../../../dist/climbing/record-state.js';
import {ReviewedFactRevisionV1Schema} from '../../../dist/climbing/spatial-observations.js';
import {importedApproachLines,planSourceProjection,type SourceHead} from './source-projection.js';
import type {ImportApproachNetwork} from './approach-network-client.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** Replay retained facts through the owner after source-integrity rules change.
 * Preview and apply bind the same graph/fact snapshot. No source or human
 * evidence is rewritten, and the normal change feed records every revision.
 * The replay sees the approach network the API's deliveries see: without it, the
 * owner's road placement of unplaced parkings and the network-routed stretches of
 * imported approaches would be planned away and come back on the next delivery. */
export async function repairSourceIntegrity(pool:Pool,mutationId:string,expectedSha256?:string,approachNetwork?:ImportApproachNetwork){
  z.string().uuid().parse(mutationId);
  if(expectedSha256)z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedSha256);
  const db=await pool.connect(),actor={id:'service:rockexplorer:source-integrity-repair',decisionId:'user:import-integrity-20261107'};
  try{
    // A preview reads one consistent snapshot without the write lock, so deliveries keep flowing while it plans. Apply
    // plans again under the lock and goes ahead when the changes are the ones reviewed, whatever else was delivered.
    if(expectedSha256){await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='60s'");
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");}
    else{await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await db.query("SET LOCAL statement_timeout='60s'");}
    const prior=(await db.query('SELECT response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
    if(prior){if(expectedSha256&&prior.response.planSha256!==expectedSha256)throw Error('Integrity repair identity already used');
      await db.query('COMMIT');return {...prior.response,replayed:true};}
    const rows=(await db.query('SELECT source_system,source_id,sequence,received_at,fact FROM climbing.current_source_facts ORDER BY sequence LIMIT 100001')).rows;
    const records=(await db.query('SELECT state FROM climbing.records ORDER BY id LIMIT 50001')).rows;
    const aliasRows=(await db.query('SELECT alias,record_id FROM climbing.aliases ORDER BY alias LIMIT 250001')).rows;
    if(rows.length>100000||records.length>50000||aliasRows.length>250000)throw Error('Integrity repair exceeds its snapshot bound');
    const states=new Map(records.map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state] as const;}));
    const heads:SourceHead[]=rows.map(row=>({sourceSystem:row.source_system,sourceId:row.source_id,sequence:Number(row.sequence),
      receivedAt:new Date(row.received_at).toISOString(),fact:ReviewedFactRevisionV1Schema.parse(row.fact)}));
    const aliases=new Map<string,string>(aliasRows.map(row=>[row.alias,row.record_id]));
    const network=approachNetwork?await approachNetwork.forLines(importedApproachLines(heads,states)):undefined;
    const plan=planSourceProjection(heads,states,aliases,{approachNetwork:network});
    // What the replay would change, not when: revision numbers and claim lists move with every unrelated delivery.
    const planSha256=canonicalHash(plan.map(p=>({id:p.id,key:p.contribution.key,withdrawn:p.contribution.withdrawn,fields:p.contribution.fields,aliases:[...p.aliases].sort()})));
    const changes=plan.map(p=>({id:p.id,from:states.get(p.id)?.record.kind??null,to:p.contribution.fields.kind,
      name:p.contribution.fields.name,withdrawn:p.contribution.withdrawn,
      parentBefore:states.get(p.id)?.record.parentId??null,parentAfter:p.contribution.fields.parentId,
      pointBefore:states.get(p.id)?.record.spatial.point??null,pointAfter:p.contribution.fields.spatial.point,
      correctionsPreserved:Object.keys(states.get(p.id)?.corrections??{})}));
    const response={mutationId,planSha256,changes,network:network?.binding??null,applied:Boolean(expectedSha256),replayed:false};
    if(!expectedSha256){await db.query('ROLLBACK');return response;}
    // Every delivery re-plans all sources, so deliveries after the preview may already have applied the reviewed
    // changes: nothing left is success, and only different changes call for a new preview.
    if(plan.length&&planSha256!==expectedSha256)throw Error('Integrity repair changes differ from the reviewed preview; preview again');
    // The mutation records what was reviewed, so replaying it with the same review is recognised.
    if(!plan.length)response.planSha256=expectedSha256;
    await new ClimbingStore(pool).projectSources(db,actor,mutationId,plan);
    const request={operation:'REPAIR_SOURCE_INTEGRITY',algorithm:1,planSha256};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor.id,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
