import {describe,expect,it,vi} from 'vitest';
import {NAVIGATION_WORKER_READY,announceNavigationWorkerReady,installOfflineNavigationFetch} from '../src/map/offline-navigation-worker.js';
const area='11111111-1111-4111-8111-111111111111';
function scope(){
  const network=vi.fn(async()=>new Response('runtime'));
  const value={fetch:network as unknown as typeof fetch,location:{href:'https://app.example/worker.js',origin:'https://app.example'}};
  return {value,network};
}
describe('offline navigation worker fetch',()=>{
  it('serves saved assets with their media type and keeps a reader-provided status',async()=>{
    const {value}=scope();
    const read=vi.fn(async(_area:string,path:string)=>path==='config.json'?'{"ok":true}':path==='slow.gph'?new Response(null,{status:504}):new Uint8Array([7]));
    installOfflineNavigationFetch(read,value);
    const config=await value.fetch('/offline-navigation/'+area+'/config.json');
    expect(config.headers.get('content-type')).toBe('application/json');expect(await config.json()).toEqual({ok:true});
    const tile=await value.fetch(new URL('https://app.example/offline-navigation/'+area+'/0/002/922.gph'));
    expect(tile.headers.get('content-type')).toBe('application/octet-stream');expect(new Uint8Array(await tile.arrayBuffer())).toEqual(new Uint8Array([7]));
    expect(read).toHaveBeenLastCalledWith(area,'0/002/922.gph');
    expect((await value.fetch(new Request('https://app.example/offline-navigation/'+area+'/slow.gph'))).status).toBe(504);
  });
  it('answers missing assets with 404 and the reason, passes the same-origin runtime through, and blocks everything else',async()=>{
    const {value,network}=scope();
    installOfflineNavigationFetch(async()=>{throw Error('Saved navigation asset unavailable');},value);
    const missing=await value.fetch('/offline-navigation/'+area+'/1/044/082.gph');
    expect(missing.status).toBe(404);expect(await missing.text()).toBe('Saved navigation asset unavailable');
    expect(await(await value.fetch('/navigation-runtime/abc/valhalla_wasm.wasm')).text()).toBe('runtime');
    expect(network).toHaveBeenCalledOnce();
    await expect(value.fetch('https://tiles.example/navigation-runtime/x')).rejects.toThrow(/external/);
    await expect(value.fetch('https://app.example/api/v1/anything')).rejects.toThrow(/external/);
    expect(network).toHaveBeenCalledOnce();
  });
  it('announces readiness with the message the route driver waits for',()=>{
    const postMessage=vi.fn();announceNavigationWorkerReady({postMessage});
    expect(postMessage).toHaveBeenCalledWith({type:NAVIGATION_WORKER_READY});
  });
});
