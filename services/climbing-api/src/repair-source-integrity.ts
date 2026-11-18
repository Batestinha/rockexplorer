import type {Pool} from 'pg';
import {LEGACY_REPLAYS_RETIRED,LegacyReplayRetired} from './legacy-replay.js';
import {z} from 'zod';
import {importedApproachLines,planSourceProjection} from './source-projection.js';
import type {ImportApproachNetwork} from './approach-network-client.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';
import {sourceProjectionHeads} from './source-projection-input.js';

/** Replay retained facts through the owner after source-integrity rules change.
 * Preview and apply bind the same graph/fact snapshot. No source or human
 * evidence is rewritten, and the normal change feed records every revision.
 * The replay sees the approach network the API's deliveries see: without it, the
 * owner's road placement of unplaced parkings and the network-routed stretches of
 * imported approaches would be planned away and come back on the next delivery. */
export async function repairSourceIntegrity(pool:Pool,mutationId:string,expectedSha256?:string,approachNetwork?:ImportApproachNetwork){
  // Delivery rules 5: Rockingest assembles every import and the owner draws no imported access. Replaying the
  // retired raw-fact intake would recreate withdrawn imports and owner-drawn approaches, so it is refused.
  if(LEGACY_REPLAYS_RETIRED)throw new LegacyReplayRetired();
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
    const store=new ClimbingStore(pool),heads=await sourceProjectionHeads(db),snapshot=await store.sourceSnapshot(db);
    const {states,aliases}=snapshot;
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
    await store.projectSources(db,actor,mutationId,plan,snapshot);
    const request={operation:'REPAIR_SOURCE_INTEGRITY',algorithm:1,planSha256};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor.id,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
