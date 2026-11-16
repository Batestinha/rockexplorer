import type {Pool} from 'pg';
import {canonicalHash} from './canonical-hash.js';
import {reconcileOutlines} from './outline-reconciler.js';

/** Owner-only release operation for a change to how outlines are drawn. Every owner start already runs a forced
 * outline pass, so this is that pass on demand: only records whose displayed shape changed get a feed event
 * (algorithm 7 rewrote every place and rough boulder, ~900 records). `all` bumps every displayed shape instead,
 * for caches that may hold shapes the reconciler never published: a drawing change shipped in the same release that
 * first seeds the reconciler, whose seed takes the new drawing as already published. */
export async function refreshSectorOutlines(pool:Pool,mutationId:string,options:{all?:boolean}={}){
  const actor='service:rockexplorer:sector-outlines',all=options.all===true;
  const request={operation:'REFRESH_SECTOR_OUTLINES',algorithm:9,all},sha=canonicalHash(request);
  const prior=(await pool.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor,mutationId])).rows[0];
  if(prior){
    if(prior.request_sha256!==sha)throw Error('Outline refresh mutation identity already used');
    return {...prior.response,replayed:true};
  }
  // A crash before the receipt leaves at most a completed pass behind; running it again finds nothing more to publish.
  const pass=await reconcileOutlines(pool,{force:true,publishAll:all});
  if(pass.outcome==='busy')throw Error('Outline reconciliation already running; retry');
  const response={mutationId,algorithm:9,all,outcome:pass.outcome,reconciliation:pass.mutationId,containers:pass.bumped,
    added:pass.added,removed:pass.removed,moved:pass.moved,through:pass.through,replayed:false};
  await pool.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request) VALUES($1,$2,$3,$4,$5)',
    [actor,mutationId,sha,JSON.stringify(response),JSON.stringify(request)]);
  return response;
}
