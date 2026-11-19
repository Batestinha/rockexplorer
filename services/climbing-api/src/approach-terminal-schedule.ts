import type {Pool} from 'pg';
import type {ClimbingStore} from './store.js';
import type {ImportApproachNetwork} from './approach-network-client.js';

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
const RELEVANT=`c.sequence>$1 AND (c.state->'record'->>'kind' IN ('APPROACH','PATH_SEGMENT','PARKING')
  OR c.state->'record'->>'kind'='SECTOR' AND c.actor='service:rockexplorer:outline-reconciler')`;

export function terminalPassDue(schedule:TerminalSchedule,pending:{seeded:boolean;changes:number;oldestMs:number;newestMs:number},sinceLastStartMs:number){
  // The first pass is the release's reviewed one (operator preview, then apply), which seeds the watermark.
  if(!pending.seeded||!pending.changes)return null;
  return Math.max(Math.min(schedule.debounceMs-pending.newestMs,schedule.maxWaitMs-pending.oldestMs),schedule.spacingMs-sinceLastStartMs);
}

export async function runApproachTerminalPass(pool:Pool,store:ClimbingStore,router:ImportApproachNetwork|undefined){
  const pass=await store.approachTerminals(router,{apply:true});
  // A stale plan (an edit landed while it was computed) leaves the watermark, so the next pass covers that edit. So does
  // a deferred imported end (Valhalla did not answer): the next pass retries it.
  if(!pass.stale&&!pass.plan.deferred.length)await pool.query(`INSERT INTO climbing.approach_terminal_watermarks(scope,sequence) VALUES($1,$2)
    ON CONFLICT(scope) DO UPDATE SET sequence=greatest(climbing.approach_terminal_watermarks.sequence,excluded.sequence),reconciled_at=clock_timestamp()`,
    [TERMINAL_SCOPE,pass.through]);
  return pass;
}

export function startApproachTerminals(pool:Pool,store:ClimbingStore,router:ImportApproachNetwork|undefined,options:{schedule?:TerminalSchedule;
  onPass?:(pass:Awaited<ReturnType<typeof runApproachTerminalPass>>)=>void;onError?:(error:unknown)=>void}={}){
  const schedule=options.schedule??TERMINAL_SCHEDULE;
  const onPass=options.onPass??(pass=>{if(pass.mutationId||pass.stale||pass.plan.deferred.length)console.log(JSON.stringify({event:'climbing-approach-terminals',
    mutationId:pass.mutationId,stale:pass.stale,changed:pass.plan.changed.size,deferred:pass.plan.deferred.length,
    outcomes:pass.plan.entries.reduce<Record<string,number>>((o,e)=>(o[e.outcome]=(o[e.outcome]??0)+1,o),{})}));});
  const onError=options.onError??(error=>console.error(JSON.stringify({event:'climbing-approach-terminals-retained-for-retry',
    reason:error instanceof Error?error.constructor.name+': '+error.message.slice(0,200):'unknown'})));
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,pending:Promise<void>|undefined,lastStart=-Infinity,failures=0;
  const step=async()=>{
    let wait=schedule.pollMs;
    try{
      const watermark=(await pool.query<{sequence:string}>('SELECT sequence::text FROM climbing.approach_terminal_watermarks WHERE scope=$1',[TERMINAL_SCOPE])).rows[0];
      const state=watermark?(await pool.query<{changes:number;oldest_ms:number|null;newest_ms:number|null}>(`SELECT count(*)::int changes,
        (extract(epoch FROM clock_timestamp()-min(c.created_at))*1000)::float8 oldest_ms,(extract(epoch FROM clock_timestamp()-max(c.created_at))*1000)::float8 newest_ms
        FROM climbing.changes c WHERE ${RELEVANT}`,[watermark.sequence])).rows[0]!:{changes:0,oldest_ms:0,newest_ms:0};
      const due=terminalPassDue(schedule,{seeded:Boolean(watermark),changes:state.changes,oldestMs:state.oldest_ms??0,newestMs:state.newest_ms??0},
        performance.now()-lastStart);
      if(due!==null&&due<=0){lastStart=performance.now();onPass(await runApproachTerminalPass(pool,store,router));wait=0;}
      else if(due!==null)wait=due;
      failures=0;
    }catch(error){failures++;onError(error);wait=Math.min(600_000,schedule.pollMs*2**(failures-1));}
    if(!stopped){timer=setTimeout(()=>{pending=step();},Math.max(0,wait));timer.unref();}
  };
  pending=step();
  return async()=>{stopped=true;if(timer)clearTimeout(timer);await pending;};
}
