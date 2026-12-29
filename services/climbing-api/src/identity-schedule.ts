import {durablePass} from './durable-pass.js';
import type {ClimbingStore} from './store.js';

/** One bounded pass, with an idle backoff. Shutdown waits for the active
 * transaction; no polling loop competes with live request traffic. */
export function startIdentityMatching(store:Pick<ClimbingStore,'reconcileIdentities'>,onError:(error:unknown)=>void){
  let delay=120_000;
  return durablePass('identity',async()=>{
    delay=await store.reconcileIdentities()?120_000:Math.min(delay*2,600_000);
    return delay;
  },onError);
}
