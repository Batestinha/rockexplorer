import {describe,expect,it,vi} from 'vitest';
import {OFFLINE_ESTIMATED_TILE_BYTES,assertOfflineCapacity,downloadOfflineAssets,offlineDownloadBytes,planOfflineTiles,type OfflineAssetStore} from '../src/map/offline-area.js';
const sha=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),x=>x.toString(16).padStart(2,'0')).join('');
function memoryStore(){const saved=new Map<string,{status:number;type:string;bytes:Uint8Array}>();const store:OfflineAssetStore&{saved:typeof saved}={saved,has:async url=>saved.has(url),put:async(url,response)=>{saved.set(url,response);}};return store;}
describe('offline area planning',()=>{
  it('plans every tile of each source over each part once, within the detail level',()=>{
    const sources=[{id:'base',minzoom:5,maxzoom:18},{id:'photo',minzoom:12,maxzoom:14}];
    const assets=planOfflineTiles(sources,[[-9.2,38.4,-9.1,38.5],[-9.2,38.4,-9.1,38.5]],13,(s,z,x,y)=>`${s.id}/${z}/${x}/${y}`);
    expect(new Set(assets.map(a=>a.url)).size).toBe(assets.length);
    expect(assets.some(a=>a.url.startsWith('base/5/'))).toBe(true);expect(assets.some(a=>a.url.startsWith('base/14/'))).toBe(false);
    expect(assets.some(a=>a.url.startsWith('photo/12/'))).toBe(true);expect(assets.some(a=>a.url.startsWith('photo/11/'))).toBe(false);
    expect(offlineDownloadBytes([{url:'a'},{url:'b',bytes:10}])).toBe(OFFLINE_ESTIMATED_TILE_BYTES+10);
    expect(()=>planOfflineTiles([{id:'x',minzoom:0,maxzoom:18}],[[-10,36,-6,42]],16,(s,z,x,y)=>`${s.id}/${z}/${x}/${y}`)).toThrow(/smaller area/);
  });
  it('refuses downloads beyond the pack limit or the browser quota',async()=>{
    await expect(assertOfflineCapacity(2*1024**3,{estimate:async()=>({quota:1e12,usage:0})})).rejects.toThrow(/under 1 GB/);
    await expect(assertOfflineCapacity(5e8,{estimate:async()=>({quota:6e8,usage:2e8})})).rejects.toThrow(/Not enough device storage/);
    await expect(assertOfflineCapacity(5e8,{estimate:async()=>({quota:1e12,usage:0})})).resolves.toBeUndefined();
    await expect(assertOfflineCapacity(5e8,undefined)).resolves.toBeUndefined();
  });
  it('downloads missing assets with integrity checks, resumes, and stops at the first failure',async()=>{
    const store=memoryStore();await store.put('t/1',{status:200,type:'image/png',bytes:new Uint8Array([1])});
    const bodies:Record<string,string>={'t/2':'two','t/3':'three'};
    const fetched:string[]=[];
    const fetchImpl=vi.fn(async(url:string)=>{fetched.push(url);if(url==='t/4')return new Response('x',{status:503});const body=bodies[url]??'';return new Response(body,{status:200,headers:{'content-type':'text/plain','x-content-sha256':await sha(body)}});}) as unknown as typeof fetch;
    const progress:number[]=[];
    const result=await downloadOfflineAssets([{url:'t/1'},{url:'t/2'},{url:'t/3',sha:await sha('three'),bytes:5}],store,{fetch:fetchImpl,onProgress:p=>{progress.push(p.done);}});
    expect(fetched).toEqual(['t/2','t/3']);expect(progress).toEqual([1,2,3]);expect(result).toEqual({done:3,total:3,bytes:8});
    expect(new TextDecoder().decode(store.saved.get('t/3')!.bytes)).toBe('three');
    await expect(downloadOfflineAssets([{url:'t/3',sha:'00'.repeat(32)}],memoryStore(),{fetch:fetchImpl})).rejects.toThrow(/integrity/);
    await expect(downloadOfflineAssets([{url:'t/2'},{url:'t/4'},{url:'t/3'}],memoryStore(),{fetch:fetchImpl})).rejects.toThrow(/interrupted \(503\)/);
    const aborted=new AbortController();aborted.abort();
    await expect(downloadOfflineAssets([{url:'t/2'}],memoryStore(),{fetch:fetchImpl,signal:aborted.signal})).rejects.toMatchObject({name:'AbortError'});
  });
});
