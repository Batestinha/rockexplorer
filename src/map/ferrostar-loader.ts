import * as bindings from '@stadiamaps/ferrostar/ferrostar_bg.js';
import type {NavigationCore} from './navigation-types.js';
/** Explicit asynchronous initialization keeps each application's bundler isolation
 * contract: the application resolves the WebAssembly asset URL, the loader does the rest.
 * One instance is shared; a failed load is retried on the next request. */
export function createFerrostarLoader(wasmUrl:string|URL):NavigationCore {
  let ready:ReturnType<NavigationCore>|undefined;
  return ()=>ready??=(async()=>{
    const response=await fetch(wasmUrl);if(!response.ok)throw Error('Navigation runtime is unavailable');
    const {instance}=await WebAssembly.instantiate(await response.arrayBuffer(),{'./ferrostar_bg.js':bindings});
    bindings.__wbg_set_wasm(instance.exports);
    (instance.exports.__wbindgen_start as ()=>void)();
    return bindings as unknown as Awaited<ReturnType<NavigationCore>>;
  })().catch(error=>{ready=undefined;throw error;});
}
