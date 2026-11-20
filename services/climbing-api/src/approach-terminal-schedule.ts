import type {Pool} from 'pg';
import type {ClimbingStore} from './store.js';
import type {ImportApproachNetwork} from './approach-network-client.js';
import type {TerrainSampler} from './terrain-sampler.js';
import {APPROACH_DERIVATIONS_ACTOR} from './approach-derivations.js';

/** Keeps every approach's stored end on its sector's published outline, after the writes that can move it.
 *
 * A pass is due when an approach, a path segment or a sector changed since the last pass's snapshot: an edit in
 * Rockdev, a delivery, or the outline reconciler publishing a moved outline (it gives the sector a revision). The
 * schedule is the outline reconciler's (debounced, spaced, never left waiting past five minutes), and a quiet owner
 * costs one small query per poll. The pass writes only the approaches whose end really changes. */
export const TERMINAL_SCOPE='approaches';
export type TerminalSchedule={debounceMs:number;spacingMs:number;maxWaitMs:number;pollMs:number};
export const TERMINAL_SCHEDULE:TerminalSchedule={debounceMs:30_000,spacingMs:120_000,maxWaitMs:300_000,pollMs:30_000};
// A sector matters only when its outline moved (the outline reconciler's revision), not for its media or text.
// A sector that states no approach (or has the owner's computed walk, so its verdict may have been withdrawn) needs the
// computed-approach planner too; the uncorrelated set is built at most once per poll, and only when a sector changed.
const RELEVANT=`c.sequence>$1 AND (c.state->'record'->>'kind' IN ('APPROACH','PATH_SEGMENT','PARKING')
  OR c.state->'record'->>'kind'='SECTOR' AND (c.actor='service:rockexplorer:outline-reconciler' OR c.state->'record' ? 'approachNotStated'
    OR c.state->'record'->>'id' IN (SELECT a.state->'record'->>'sectorId' FROM climbing.records a WHERE a.state->'record' ? 'computedApproach')))`;
/** Approach derivations follow the same writes, the terminal pass's included, but not their own. A new pinned DTM is a new
 * scope, seeded by the release's reviewed apply, so every metric is recomputed against it once. */
const DERIVATIONS_RELEVANT=`${RELEVANT} AND c.actor<>'${APPROACH_DERIVATIONS_ACTOR}'`;
export const derivationsScope=(terrain:TerrainSampler['pin']|undefined)=>'approach-derivations:'+(terrain?terrain.sha256.slice(0,16):'no-terrain');

export function terminalPassDue(schedule:TerminalSchedule,pending:{seeded:boolean;changes:number;oldestMs:number;newestMs:number},sinceLastStartMs:number){
  // The first pass is the release's reviewed one (operator preview, then apply), which seeds the watermark.
  if(!pending.seeded||!pending.changes)return null;
  return Math.max(Math.min(schedule.debounceMs-pending.newestMs,schedule.maxWaitMs-pending.oldestMs),schedule.spacingMs-sinceLastStartMs);
}

const advance=(pool:Pool,scope:string,through:string)=>pool.query(`INSERT INTO climbing.approach_terminal_watermarks(scope,sequence) VALUES($1,$2)
    ON CONFLICT(scope) DO UPDATE SET sequence=greatest(climbing.approach_terminal_watermarks.sequence,excluded.sequence),reconciled_at=clock_timestamp()`,
    [scope,through]);
export async function runApproachTerminalPass(pool:Pool,store:ClimbingStore,router:ImportApproachNetwork|undefined,options:{computed?:boolean}={}){
  // The network caches the pass filled are released when it ends, whatever the outcome (memory gate, 11-20).
  let pass:Awaited<ReturnType<ClimbingStore['approachTerminals']>>;
  try{pass=await store.approachTerminals(router,{apply:true,...(options.computed?{computed:true}:{})});}
  finally{router?.releaseCaches?.();}
  // A stale plan (an edit landed while it was computed) leaves the watermark, so the next pass covers that edit. So does
  // a deferred imported end (Valhalla did not answer): the next pass retries it.
  if(!pass.stale&&!pass.plan.deferred.length)await advance(pool,TERMINAL_SCOPE,pass.through);
  return pass;
}
export async function runApproachDerivationsPass(pool:Pool,store:ClimbingStore,terrain:(()=>TerrainSampler)|undefined){
  const sampler=terrain?.();const pass=await store.approachDerivations(sampler,{apply:true});
  // A deferred sector (terrain reads incomplete) keeps the watermark, so the next pass measures it again.
  if(!pass.stale&&!pass.plan.deferred.length)await advance(pool,derivationsScope(sampler?.pin),pass.through);
  return pass;
}

export function startApproachTerminals(pool:Pool,store:ClimbingStore,router:ImportApproachNetwork|undefined,options:{schedule?:TerminalSchedule;
  computed?:boolean;onPass?:(pass:Awaited<ReturnType<typeof runApproachTerminalPass>>)=>void;onError?:(error:unknown)=>void}={}){
  return startWatermarkedPass(pool,{scope:TERMINAL_SCOPE,relevant:RELEVANT,schedule:options.schedule??TERMINAL_SCHEDULE,
    run:()=>runApproachTerminalPass(pool,store,router,{computed:options.computed===true}),
    onPass:options.onPass??(pass=>{if(pass.mutationId||pass.stale||pass.plan.deferred.length)console.log(JSON.stringify({event:'climbing-approach-terminals',
      mutationId:pass.mutationId,stale:pass.stale,changed:pass.plan.changed.size,deferred:pass.plan.deferred.length,
      outcomes:pass.plan.entries.reduce<Record<string,number>>((o,e)=>(o[e.outcome]=(o[e.outcome]??0)+1,o),{})}));}),
    onError:options.onError??(error=>console.error(JSON.stringify({event:'climbing-approach-terminals-retained-for-retry',
      reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})))});
}
/** Approach derivations on the terminal pass's schedule (they read the ends it stores). */
export function startApproachDerivations(pool:Pool,store:ClimbingStore,terrain:(()=>TerrainSampler)|undefined,options:{schedule?:TerminalSchedule;
  onPass?:(pass:Awaited<ReturnType<typeof runApproachDerivationsPass>>)=>void;onError?:(error:unknown)=>void}={}){
  const pin=terrain?.().pin;
  return startWatermarkedPass(pool,{scope:derivationsScope(pin),relevant:DERIVATIONS_RELEVANT,schedule:options.schedule??TERMINAL_SCHEDULE,
    run:()=>runApproachDerivationsPass(pool,store,terrain),
    onPass:options.onPass??(pass=>{if(pass.mutationId||pass.stale||pass.plan.deferred.length)console.log(JSON.stringify({event:'climbing-approach-derivations',
      mutationId:pass.mutationId,stale:pass.stale,changed:pass.plan.changed.size,deferred:pass.plan.deferred.length,errors:pass.plan.entries.filter(e=>e.error).length,
      preferred:pass.plan.entries.filter(e=>e.preferred).length}));}),
    onError:options.onError??(error=>console.error(JSON.stringify({event:'climbing-approach-derivations-retained-for-retry',
      reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})))});
}
function startWatermarkedPass<P>(pool:Pool,options:{scope:string;relevant:string;schedule:TerminalSchedule;run:()=>Promise<P>;
  onPass:(pass:P)=>void;onError:(error:unknown)=>void}){
  const {scope,relevant,schedule,onPass,onError}=options;
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,pending:Promise<void>|undefined,lastStart=-Infinity,failures=0;
  const step=async()=>{
    let wait=schedule.pollMs;
    try{
      const watermark=(await pool.query<{sequence:string}>('SELECT sequence::text FROM climbing.approach_terminal_watermarks WHERE scope=$1',[scope])).rows[0];
      const state=watermark?(await pool.query<{changes:number;oldest_ms:number|null;newest_ms:number|null}>(`SELECT count(*)::int changes,
        (extract(epoch FROM clock_timestamp()-min(c.created_at))*1000)::float8 oldest_ms,(extract(epoch FROM clock_timestamp()-max(c.created_at))*1000)::float8 newest_ms
        FROM climbing.changes c WHERE ${relevant}`,[watermark.sequence])).rows[0]!:{changes:0,oldest_ms:0,newest_ms:0};
      const due=terminalPassDue(schedule,{seeded:Boolean(watermark),changes:state.changes,oldestMs:state.oldest_ms??0,newestMs:state.newest_ms??0},
        performance.now()-lastStart);
      if(due!==null&&due<=0){lastStart=performance.now();onPass(await options.run());wait=0;}
      else if(due!==null)wait=due;
      failures=0;
    }catch(error){failures++;onError(error);wait=Math.min(600_000,schedule.pollMs*2**(failures-1));}
    if(!stopped){timer=setTimeout(()=>{pending=step();},Math.max(0,wait));timer.unref();}
  };
  pending=step();
  return async()=>{stopped=true;if(timer)clearTimeout(timer);await pending;};
}
