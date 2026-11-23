import type {RockSuiteClimbDelivery} from '../../../dist/climbing/climb-delivery.js';

/** CLIMBING_TRACE_GAPS (e7 2026-11-22): a rules-7 TRACE comparison may carry `gaps` (core 2.11.0). Rockdev's live web reads
 * core 2.9.2 records strictly and refuses the field, so until every reader runs 2.11.0 a delivery carrying it (any `gaps`
 * key, even empty) is refused (422 trace_gaps_disabled) before any proof. Route stubs are NOT gated here: they reach a
 * record as 2.9.2 shapes (estimated connectors around the network run), which every reader parses. */
export function traceGapsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_TRACE_GAPS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_TRACE_GAPS must be off, or on:readers-checked:<who/when> after the readers check');
}
let enabled=false;
/** Read the flag once per process (API and operator alike), before any write. */
export function applyTraceGaps(env:NodeJS.ProcessEnv):boolean{enabled=traceGapsEnabled(env);return enabled;}
export const traceGapsAllowed=()=>enabled;
/** The first delivered record whose TRACE comparisons carry `gaps`, or undefined. */
export function traceGapsRecord(payload:Pick<RockSuiteClimbDelivery,'records'>):string|undefined{
  return payload.records.find(r=>r.fields.traceComparisons?.some(c=>(c as {gaps?:unknown}).gaps!==undefined))?.id;
}
