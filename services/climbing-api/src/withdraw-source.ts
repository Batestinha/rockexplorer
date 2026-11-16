import type {Pool} from 'pg';
import {z} from 'zod';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';
import {planSourceWithdrawal} from '../../../dist/climbing/source-withdrawal.js';

/** Explicit source-scoped operator action, with a reviewable plan and exact
 * snapshot binding. The audit and ordinary consumer change feed commit together. */
export async function withdrawSource(pool:Pool,sourceId:string,mutationId:string,reason:string,expectedSha256?:string,only?:readonly string[]){
  z.string().uuid().parse(sourceId);z.string().uuid().parse(mutationId);z.string().trim().min(1).max(2000).parse(reason);
  if(expectedSha256)z.string().regex(/^[a-f0-9]{64}$/u).parse(expectedSha256);
  const recordIds=only===undefined?undefined:[...new Set(z.array(z.string().min(1).max(200)).min(1).max(4096).parse(only))].sort();
  const db=await pool.connect(),store=new ClimbingStore(pool),actor={id:'service:rockexplorer:source-withdrawal',decisionId:'operator:'+mutationId};
  try{
    await db.query(expectedSha256?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='60s'");
    if(expectedSha256)await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const old=(await db.query('SELECT response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
    if(old){if(old.response.sourceId!==sourceId||old.response.reason!==reason||JSON.stringify(old.response.recordIds)!==JSON.stringify(recordIds)||expectedSha256&&old.response.planSha256!==expectedSha256)throw Error('Source withdrawal identity conflict');
      await db.query('COMMIT');return {...old.response,replayed:true};}
    const snapshot=await store.sourceSnapshot(db);
    if(recordIds?.some(id=>!snapshot.states.has(id)))throw Error('Source withdrawal record unavailable');
    const plan=planSourceWithdrawal(snapshot.states,sourceId,recordIds?new Set(recordIds):undefined);
    const changes=[...plan.changed].map(([id,s])=>({id,kind:s.record.kind,name:s.record.name,stage:s.record.stage,
      previousRevision:snapshot.states.get(id)!.record.revision})).sort((a,b)=>a.id.localeCompare(b.id));
    const planSha256=canonicalHash({sourceId,reason,...(recordIds?{recordIds}:{}),changes,protected:plan.protectedIds,
      revisions:[...plan.changed].map(([id,s])=>[id,s.contributions])});
    const response={sourceId,mutationId,reason,...(recordIds?{recordIds}:{}),planSha256,changes,withdrawnContributions:plan.contributions,
      protectedIds:plan.protectedIds,applied:Boolean(expectedSha256),replayed:false};
    if(!expectedSha256){await db.query('ROLLBACK');return response;}
    if(planSha256!==expectedSha256)throw Error('Source withdrawal snapshot changed; preview again');
    await store.withdrawSource(db,actor,mutationId,snapshot.states,plan.changed);
    const request={operation:'SOURCE_WITHDRAWAL',sourceId,reason,...(recordIds?{recordIds}:{}),planSha256};
    await db.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
      [actor.id,mutationId,canonicalHash(request),JSON.stringify(response),JSON.stringify(request)]);
    await db.query('COMMIT');return response;
  }catch(error){await db.query('ROLLBACK').catch(()=>undefined);throw error;}finally{db.release();}
}
