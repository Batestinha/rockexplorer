export type ShellAsset={url:string;revision?:string|null;core?:boolean};
/** Public application assets only; neither API responses nor credentials enter
 * this store. Two downloads at a time, with optional work paused during input. */
export function createOfflineShell({assets,cacheName,retainedCachePrefixes=[],normalize=(response:Response)=>response,canPrepareBackground=async()=>true}:{
  assets:readonly ShellAsset[];cacheName:string;retainedCachePrefixes?:readonly string[];normalize?:(response:Response)=>Response|Promise<Response>;
  canPrepareBackground?:()=>Promise<boolean>;
}){
  const urls=new Set(assets.map(a=>new URL(a.url,location.origin).pathname));
  let pausedUntil=0,preparing:Promise<void>|undefined,explicit=false;
  // Only content-addressed public assets may be served from older releases.
  // Never fall back to old HTML, protected records, or another application's cache.
  const immutable=(path:string)=>/^\/assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/u.test(path);
  const retained=async(path:string)=>{
    if(!immutable(path))return;
    for(const name of await caches.keys())if(name!==cacheName&&retainedCachePrefixes.some(prefix=>name.startsWith(prefix))){
      const response=await(await caches.open(name)).match(path,{ignoreSearch:true});if(response)return normalize(response);
    }
  };
  const getCache=()=>caches.open(cacheName);
  const save=async(cache:Cache,url:string)=>{
    const path=new URL(url,location.origin).pathname;
    if(!urls.has(path)||path.startsWith('/api/')||path.startsWith('/platform-api/'))throw Error('Invalid offline shell asset');
    if(await cache.match(path))return;
    const response=await fetch(path,{credentials:'same-origin',redirect:'error',cache:immutable(path)?'force-cache':'reload'});
    if(!response.ok)throw Error('Offline application preparation failed');
    await cache.put(path,await normalize(response));
  };
  const download=async(entries:readonly ShellAsset[],optional:boolean)=>{
    const cache=await getCache();let index=0,failed:unknown;
    await Promise.all(Array.from({length:2},async()=>{
      while(index<entries.length&&!failed){
        // Do not keep a hidden or closed application's worker downloading. A
        // visible client resumes from cached assets; an explicit download is
        // allowed to finish even when its tab loses focus.
        if(optional&&!explicit){
          const visible=await canPrepareBackground();
          if(!explicit&&!visible)return;
        }
        if(optional&&!explicit&&pausedUntil>Date.now()){await new Promise(resolve=>setTimeout(resolve,Math.min(250,pausedUntil-Date.now())));continue;}
        // Another downloader may consume the final entry during the visibility
        // await; claim the next entry only after rechecking the shared cursor.
        if(index>=entries.length||failed)return;
        const entry=entries[index++]!;
        try{await save(cache,entry.url);}catch(error){failed=error;}
      }
    }));
    if(failed)throw failed;
  };
  return {
    install:()=>download(assets.filter(a=>a.core),false),
    prepare:()=>{explicit=true;return preparing??(preparing=download(assets,false).finally(()=>{preparing=undefined;explicit=false;}));},
    prepareBackground:()=>preparing??(preparing=download(assets,true).finally(()=>{preparing=undefined;explicit=false;})),
    // A pointer event must not shorten the quiet window protecting navigation
    // or the first useful map. Explicit offline preparation still bypasses it.
    pause:(milliseconds:number)=>{pausedUntil=Math.max(pausedUntil,Date.now()+Math.max(0,Math.min(milliseconds,30000)));},
    has:(path:string)=>urls.has(path)||immutable(path),
    match:async(path:string)=>{const cached=await(await getCache()).match(path);return cached?normalize(cached):undefined;},
    fetch:async(request:Request,waitUntil?:(work:Promise<unknown>)=>void)=>{
      const cache=await getCache(),path=new URL(request.url).pathname,cached=await cache.match(path);
      if(cached)return normalize(cached);
      if(!urls.has(path)){const old=await retained(path);if(old)return old;}
      const response=await fetch(request);if(response.ok&&urls.has(path)){
        // Stream foreground assets immediately; writing their public offline copy
        // must not delay module parsing or compete with the next navigation.
        const write=Promise.resolve(normalize(response.clone())).then(value=>cache.put(path,value)).catch(()=>undefined);
        if(waitUntil)waitUntil(write);else await write;
      }
      return normalize(response);
    },
  };
}
