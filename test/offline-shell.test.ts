import {afterEach,describe,it,expect,vi} from 'vitest';
import {createOfflineShell} from '../src/map/offline-shell.js';
import {coreOfflineAssets} from '../src/map/offline-manifest.js';
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
function fixture(){
  const stores=new Map<string,Map<string,Response>>();
  vi.stubGlobal('location',{origin:'https://fixture.invalid'});
  vi.stubGlobal('caches',{keys:async()=>[...stores.keys()],delete:async(name:string)=>stores.delete(name),open:async(name:string)=>{
    const store=stores.get(name)??new Map<string,Response>();stores.set(name,store);
    return {keys:async()=>[...store.keys()].map(path=>({url:'https://fixture.invalid'+path})),match:async(path:string)=>store.get(path)?.clone(),put:async(path:string,response:Response)=>{store.set(path,response.clone());}};
  }});
  return stores;
}
describe('staged public offline assets',()=>{
  it('honors an explicit download while a background visibility check is pending',async()=>{
    fixture();let release!:(visible:boolean)=>void;const checking=new Promise<boolean>(resolve=>{release=resolve;});
    const fetched=vi.fn(async()=>new Response('asset'));vi.stubGlobal('fetch',fetched);
    const shell=createOfflineShell({assets:[{url:'/assets/editor-abcdefgh.js'}],cacheName:'app',canPrepareBackground:()=>checking});
    const background=shell.prepareBackground();await Promise.resolve();const explicit=shell.prepare();release(false);
    await Promise.all([background,explicit]);expect(fetched).toHaveBeenCalledTimes(1);
  });
  it('stops optional work without visible clients, resumes missing files and allows explicit offline downloads',async()=>{
    fixture();let visible=true;const fetched:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{fetched.push(path);visible=false;return new Response(path);}));
    const shell=createOfflineShell({assets:Array.from({length:6},(_,n)=>({url:`/assets/editor-${n}abcdefgh.js`})),cacheName:'app',canPrepareBackground:async()=>visible});
    await shell.prepareBackground();expect(fetched.length).toBeGreaterThan(0);expect(fetched.length).toBeLessThanOrEqual(2);
    const completed=fetched.length;await shell.prepareBackground();expect(fetched).toHaveLength(completed);
    visible=true;await shell.prepareBackground();expect(fetched.length).toBeGreaterThan(completed);
    await shell.prepare();expect(fetched).toHaveLength(6);expect(new Set(fetched).size).toBe(6);
  });
  it('stops optional downloads while an update is in progress, but never an explicit one',async()=>{
    fixture();const registration:{installing:unknown;waiting:unknown}={installing:null,waiting:null};vi.stubGlobal('registration',registration);
    const fetched:string[]=[];vi.stubGlobal('fetch',vi.fn(async(path:string)=>{fetched.push(path);registration.installing={};return new Response(path);}));
    const shell=createOfflineShell({assets:Array.from({length:8},(_,n)=>({url:`/assets/editor-${n}abcdefgh.js`})),cacheName:'app'});
    await shell.prepareBackground();expect(fetched.length).toBeGreaterThan(0);expect(fetched.length).toBeLessThanOrEqual(2);const stopped=fetched.length;
    registration.installing=null;registration.waiting={};await shell.prepareBackground();expect(fetched).toHaveLength(stopped);
    await shell.prepare();expect(fetched).toHaveLength(8);
  });
  it('reuses an unchanged unversioned file from the previous version and refetches a changed one',async()=>{
    fixture();const fetched:string[]=[];vi.stubGlobal('fetch',vi.fn(async(path:string)=>{fetched.push(path);return new Response('from network '+fetched.length);}));
    const old=createOfflineShell({assets:[{url:'/fonts/a.pbf',revision:'1'},{url:'/fonts/b.pbf',revision:'1'},{url:'/fonts/none.pbf'}],cacheName:'app-1',retainedCachePrefixes:['app-']});await old.prepare();expect(fetched).toHaveLength(3);
    const kept=await(await old.match('/fonts/a.pbf'))!.text();
    const next=createOfflineShell({assets:[{url:'/fonts/a.pbf',revision:'1'},{url:'/fonts/b.pbf',revision:'2'},{url:'/fonts/none.pbf'}],cacheName:'app-2',retainedCachePrefixes:['app-']});await next.prepare();
    expect(fetched.slice(3)).toEqual(['/fonts/b.pbf','/fonts/none.pbf']);
    expect(await(await next.match('/fonts/a.pbf'))!.text()).toBe(kept);
    const third=createOfflineShell({assets:[{url:'/fonts/a.pbf',revision:'1'}],cacheName:'app-3',retainedCachePrefixes:['app-']});await third.prepare();expect(fetched).toHaveLength(5);
  });
  describe('old version cleanup',()=>{
    const seed=(stores:Map<string,Map<string,Response>>,...names:string[])=>{for(const name of names)stores.set(name,new Map([['/fonts/a.pbf',new Response('old')]]));};
    const assets=[{url:'/fonts/a.pbf',revision:'1'},{url:'/assets/editor-abcdefgh.js'}];
    const shell=()=>createOfflineShell({assets,cacheName:'app-4',retainedCachePrefixes:['app-','legacy-']});
    it('keeps only the newest previous version once the download is complete',async()=>{
      const stores=fixture();seed(stores,'legacy-1','app-1','app-2','app-3');vi.stubGlobal('fetch',vi.fn(async(path:string)=>new Response(path)));
      await shell().prepare();expect([...stores.keys()]).toEqual(['app-3','app-4']);
    });
    it('keeps one more version while the download is incomplete, and never another app or cache',async()=>{
      const stores=fixture();seed(stores,'app-1','other-1','app-2','app-3');
      await shell().cleanup();expect([...stores.keys()]).toEqual(['other-1','app-2','app-3','app-4']);
    });
    it('reuses a file from the kept version before removing the older ones',async()=>{
      const stores=fixture();seed(stores,'app-1','app-2','app-3');const fetched=vi.fn(async(path:string)=>new Response(path));vi.stubGlobal('fetch',fetched);
      const old=createOfflineShell({assets,cacheName:'app-3'});stores.delete('app-3');await old.prepare();const next=shell();await next.cleanup();
      fetched.mockClear();await next.prepare();expect(fetched).not.toHaveBeenCalled();expect(await(await next.match('/fonts/a.pbf'))!.text()).toBe('/fonts/a.pbf');
    });
    it('leaves everything alone while a newer version is installing, and survives storage errors',async()=>{
      const stores=fixture();seed(stores,'app-1','app-2','app-3');vi.stubGlobal('registration',{installing:{},waiting:null});
      await shell().cleanup();expect(stores.has('app-1')).toBe(true);
      vi.stubGlobal('registration',{installing:null,waiting:null});vi.stubGlobal('caches',{keys:async()=>{throw Error('blocked');}});await expect(shell().cleanup()).resolves.toBeUndefined();
    });
  });
  it('does not let a short input pause restart downloads during the navigation quiet window',async()=>{
    fixture();vi.useFakeTimers();const fetched=vi.fn(async()=>new Response('asset'));vi.stubGlobal('fetch',fetched);
    const shell=createOfflineShell({assets:[{url:'/assets/editor-abcdefgh.js'}],cacheName:'app'});
    shell.pause(15000);const preparing=shell.prepareBackground();
    await vi.advanceTimersByTimeAsync(1000);shell.pause(1200);shell.pause(0);
    await vi.advanceTimersByTimeAsync(13999);expect(fetched).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);await preparing;expect(fetched).toHaveBeenCalledTimes(1);
  });
  it('follows only static HTML imports, not emitted or dynamic workflows',()=>{
    const core=coreOfflineAssets({'index.html':{file:'main.js',isEntry:true,imports:['shared'],css:['main.css']},shared:{file:'shared.js'},editor:{file:'editor.js',isEntry:true}});
    expect([...core]).toEqual(['index.html','main.js','main.css','shared.js']);
  });
  it('installs the core, caps downloads at two and verifies every optional asset before explicit readiness',async()=>{
    fixture();let active=0,peak=0;const fetched:string[]=[];
    vi.stubGlobal('fetch',vi.fn(async(path:string)=>{active++;peak=Math.max(peak,active);fetched.push(path);
      await new Promise(r=>setTimeout(r,3));active--;return new Response(path);}));
    const assets=[{url:'/index.html',core:true},...Array.from({length:6},(_,n)=>({url:`/assets/editor-${n}abcdefgh.js`}))];
    const shell=createOfflineShell({assets,cacheName:'app-new'});await shell.install();expect(fetched).toEqual(['/index.html']);
    shell.pause(30000);const background=shell.prepareBackground();await shell.prepare();await background;
    expect(peak).toBe(2);expect(fetched.length).toBe(7);await shell.prepare();expect(fetched.length).toBe(7);
  });
  it('reuses immutable HTTP assets but refreshes unversioned shell files',async()=>{
    fixture();const fetcher=vi.fn(async()=>new Response('asset'));vi.stubGlobal('fetch',fetcher);
    const shell=createOfflineShell({assets:[{url:'/index.html',core:true},{url:'/assets/main-abcdefgh.js',core:true}],cacheName:'app'});
    await shell.install();expect(fetcher.mock.calls).toEqual([
      ['/index.html',{credentials:'same-origin',redirect:'error',cache:'reload'}],
      ['/assets/main-abcdefgh.js',{credentials:'same-origin',redirect:'error',cache:'force-cache'}],
    ]);
  });
  it('streams foreground assets before the offline copy finishes',async()=>{
    fixture();let finish!:()=>void;const writing=new Promise<void>(resolve=>{finish=resolve;});
    vi.stubGlobal('caches',{open:async()=>({match:async()=>undefined,put:()=>writing})});
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('module')));
    const shell=createOfflineShell({assets:[{url:'/assets/main-abcdefgh.js'}],cacheName:'app'}),pending:Promise<unknown>[]=[];
    const response=await shell.fetch(new Request('https://fixture.invalid/assets/main-abcdefgh.js'),work=>pending.push(work));
    expect(await response.text()).toBe('module');expect(pending).toHaveLength(1);finish();await Promise.all(pending);
  });
  it('preserves pinned old chunks without reading protected or unrelated caches',async()=>{
    const stores=fixture();stores.set('app-old',new Map([['/assets/editor-abcdefgh.js',new Response('pinned')],['/index.html',new Response('old html')]]));
    stores.set('other-app',new Map([['/assets/secret-abcdefgh.js',new Response('wrong owner')]]));
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('missing',{status:404})));
    const shell=createOfflineShell({assets:[],cacheName:'app-new',retainedCachePrefixes:['app-']});
    expect(await(await shell.fetch(new Request('https://fixture.invalid/assets/editor-abcdefgh.js'))).text()).toBe('pinned');
    expect((await shell.fetch(new Request('https://fixture.invalid/assets/secret-abcdefgh.js'))).status).toBe(404);
    expect(shell.has('/api/secret')).toBe(false);expect(shell.has('/index.html')).toBe(false);
    expect(await shell.match('/index.html')).toBeUndefined();
  });
  it('does not report readiness after a failed dependency and retries only missing files',async()=>{
    fixture();let available=false;const fetcher=vi.fn(async(path:string)=>new Response(path,{status:available||path==='/index.html'?200:503}));vi.stubGlobal('fetch',fetcher);
    const shell=createOfflineShell({assets:[{url:'/index.html',core:true},{url:'/assets/editor-abcdefgh.js'}],cacheName:'app'});
    await shell.install();await expect(shell.prepare()).rejects.toThrow('preparation failed');available=true;await shell.prepare();expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['/index.html','/assets/editor-abcdefgh.js','/assets/editor-abcdefgh.js']);
  });
});
