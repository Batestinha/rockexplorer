import type {ClimbingStore} from './store.js';

/** One bounded pass, with an idle backoff. Shutdown waits for the active
 * transaction; no polling loop competes with live request traffic. */
export function startIdentityMatching(store:Pick<ClimbingStore,'reconcileIdentities'>,onError:(error:unknown)=>void){
  let stopped=false,delay=120_000,timer:ReturnType<typeof setTimeout>|undefined,pending:Promise<void>|undefined;
  const run=async()=>{try{const changed=await store.reconcileIdentities();delay=changed?120_000:Math.min(delay*2,600_000);}
    catch(error){onError(error);delay=Math.min(delay*2,600_000);}
    if(!stopped){timer=setTimeout(()=>{pending=run();},delay);timer.unref();}};
  timer=setTimeout(()=>{pending=run();},delay);timer.unref();
  return async()=>{stopped=true;if(timer)clearTimeout(timer);await pending;};
}
