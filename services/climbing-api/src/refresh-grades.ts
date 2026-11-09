import type {Pool} from 'pg';
import {canonicalHash} from './canonical-hash.js';
import {canonicalValue} from '../../../dist/climbing/record-state.js';
import {normalizeGrade} from '../../../dist/climbing/grade-normalize.js';

/** Owner-only release operation. Every boulder grade resolves to Font (record-state.ts); records stored before that
 * rule get the same resolved grade through a normal feed event. Contributions, corrections and source facts keep
 * the printed grade, so this writes exactly what resolving the record again would. */
export async function refreshGrades(pool:Pool,mutationId:string){
  const client=await pool.connect(),actor='service:rockexplorer:grades';
  const request={operation:'REFRESH_GRADES',algorithm:1},sha=canonicalHash(request);
  try{
    await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='60s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
    if(prior){
      if(prior.request_sha256!==sha)throw Error('Grade refresh mutation identity already used');
      await client.query('COMMIT');return {...prior.response,replayed:true};
    }
    const rows=(await client.query(`SELECT id,state#>'{record,grade}' grade FROM climbing.records
      WHERE jsonb_typeof(state#>'{record,grade}')='object' ORDER BY id`)).rows as {id:string;grade:{system:string;value:string}}[];
    const changed=rows.map(row=>({id:row.id,grade:normalizeGrade(row.grade)})).filter((row,i)=>canonicalValue(row.grade)!==canonicalValue(rows[i]!.grade));
    const events=changed.length?(await client.query(`WITH wanted AS (
        SELECT * FROM jsonb_to_recordset($3::jsonb) AS w(id text,grade jsonb)
      ),updated AS (
        UPDATE climbing.records r SET revision=r.revision+1,
          state=jsonb_set(jsonb_set(r.state,'{record,grade}',w.grade),'{record,revision}',to_jsonb(r.revision+1)),updated_at=clock_timestamp()
        FROM wanted w WHERE r.id=w.id RETURNING r.id,r.revision,r.state
      ) INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        SELECT id,revision,'EDIT',$1,'release:font-grades-v1',$2,state FROM updated ORDER BY id
        RETURNING sequence::text`,[actor,mutationId,JSON.stringify(changed)])).rows:[];
    const response={mutationId,algorithm:1,grades:events.length,through:events.at(-1)?.sequence??null,replayed:false};
    await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor,mutationId,sha,JSON.stringify(response),JSON.stringify(request)]);
    await client.query('COMMIT');return response;
  }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
}
