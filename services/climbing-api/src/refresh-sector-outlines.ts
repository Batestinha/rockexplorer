import type {Pool} from 'pg';
import {canonicalHash} from './canonical-hash.js';
import {ROUGH_POSITION_METRES} from './sector-outlines.js';

/** Owner-only release operation. Existing offline caches need a normal feed
 * event when the presentation algorithm changes, without rewriting evidence. */
export async function refreshSectorOutlines(pool:Pool,mutationId:string){
  const client=await pool.connect(),actor='service:rockexplorer:sector-outlines';
  const request={operation:'REFRESH_SECTOR_OUTLINES',algorithm:5},sha=canonicalHash(request);
  try{
    await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(prior){
      if(prior.request_sha256!==sha)throw Error('Outline refresh mutation identity already used');
      await client.query('COMMIT');return {...prior.response,replayed:true};
    }
    const events=(await client.query(`WITH updated AS (
      UPDATE climbing.records SET revision=revision+1,
        state=jsonb_set(state,'{record,revision}',to_jsonb(revision+1)),updated_at=clock_timestamp()
      -- Rough boulders too: they are drawn provisionally near their anchor, which the outlines work out.
      WHERE state#>>'{record,kind}' IN('SECTOR','AREA','REGION') OR state#>>'{record,kind}' IN('BOULDER','LOW_CLIFF')
        AND jsonb_typeof(state#>'{record,spatial,point}')='object' AND (state#>>'{record,spatial,precision}'='SKETCH'
          OR coalesce((state#>>'{record,spatial,horizontalUncertaintyMetres}')::float8,0)>${ROUGH_POSITION_METRES})
      RETURNING id,revision,state
    ) INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
      SELECT id,revision,'EDIT',$1,'release:provisional-rough-boulders-v5',$2,state FROM updated ORDER BY id
      RETURNING sequence::text`,[actor,mutationId])).rows;
    const response={mutationId,algorithm:5,containers:events.length,through:events.at(-1)?.sequence??null,replayed:false};
    await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,mutationId,sha,JSON.stringify(response),JSON.stringify(request)]);
    await client.query('COMMIT');return response;
  }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
}
