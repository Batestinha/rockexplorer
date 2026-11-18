import type {Pool} from 'pg';
import {LEGACY_REPLAYS_RETIRED,LegacyReplayRetired} from './legacy-replay.js';
import {z} from 'zod';
import {RecordStateSchema} from '../../../dist/climbing/record-state.js';
import {ReviewedFactRevisionV1Schema} from '../../../dist/climbing/spatial-observations.js';
import {importedApproachLines,planSourceProjection,type SourceHead} from './source-projection.js';
import type {ImportApproachNetwork} from './approach-network-client.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** Replay retained facts through the owner, restricted to access contributions.
 * Preview and apply bind the same graph/fact snapshot. No source or human
 * evidence is rewritten, and the normal change feed records every revision.
 * With the approach network configured, imported lines are re-snapped onto the
 * current release exactly as a fresh import would be. */
export async function repairSourceAccess(pool:Pool,mutationId:string,expectedSha256?:string,approachNetwork?:ImportApproachNetwork){
  // Delivery rules 5: Rockingest assembles every import and the owner draws no imported access. Replaying the
  // retired raw-fact intake would recreate withdrawn imports and owner-drawn approaches, so it is refused.
  if(LEGACY_REPLAYS_RETIRED)throw new LegacyReplayRetired();
  z.string().uuid().parse(mutationId);
  if(expectedSha256)z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedSha256);
  const db=await pool.connect(),actor={id:'service:rockexplorer:source-access-repair',decisionId:'user:sector-access-20261107'};
  try{
    await db.query(expectedSha256?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await db.query("SET LOCAL statement_timeout='60s'");
    if(expectedSha256)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await db.query('SELECT response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
    if(prior){if(expectedSha256&&prior.response.planSha256!==expectedSha256)throw Error('Access repair identity already used');
      await db.query('COMMIT');return {...prior.response,replayed:true};}
    const rows=(await db.query('SELECT source_system,source_id,sequence,received_at,fact FROM climbing.current_source_facts ORDER BY sequence LIMIT 100001')).rows;
    const records=(await db.query('SELECT state FROM climbing.records ORDER BY id LIMIT 50001')).rows;
    const aliasRows=(await db.query('SELECT alias,record_id FROM climbing.aliases ORDER BY alias LIMIT 250001')).rows;
    if(rows.length>100000||records.length>50000||aliasRows.length>250000)throw Error('Access repair exceeds its snapshot bound');
    const states=new Map(records.map(row=>{const state=RecordStateSchema.parse(row.state);return [state.record.id,state] as const;}));
    const heads:SourceHead[]=rows.map(row=>({sourceSystem:row.source_system,sourceId:row.source_id,sequence:Number(row.sequence),
      receivedAt:new Date(row.received_at).toISOString(),fact:ReviewedFactRevisionV1Schema.parse(row.fact)}));
    const aliases=new Map<string,string>(aliasRows.map(row=>[row.alias,row.record_id]));
    const network=approachNetwork?await approachNetwork.forLines(importedApproachLines(heads,states)):undefined;
    const plan=planSourceProjection(heads,states,aliases,{approachNetwork:network}).filter(p=>['PARKING','APPROACH','PATH_SEGMENT'].includes(p.contribution.fields.kind)&&
      (p.contribution.key.startsWith('climbing_ingest:')||p.contribution.key.startsWith('source_access:')));
    const planSha256=canonicalHash({plan,revisions:[...states].map(([id,state])=>[id,state.record.revision])});
    const changes=plan.map(p=>({id:p.id,from:states.get(p.id)?.record.kind??null,to:p.contribution.fields.kind,
      name:p.contribution.fields.name,withdrawn:p.contribution.withdrawn}));
    const response={mutationId,planSha256,changes,network:network?.binding??null,applied:Boolean(expectedSha256),replayed:false};
    if(!expectedSha256){await db.query('ROLLBACK');return response;}
    if(planSha256!==expectedSha256)throw Error('Access repair snapshot changed; preview again');
    await new ClimbingStore(pool).projectSources(db,actor,mutationId,plan);
    const request={operation:'REPAIR_SOURCE_ACCESS',algorithm:2,planSha256,network:network?.binding??null};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor.id,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
