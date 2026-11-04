/** Runs inside an application's routing worker. routewasm fetches graph tiles,
 * configuration and locales by URL; saved assets answer those requests, the
 * same-origin verified runtime passes through, and nothing else leaves the worker. */
export const NAVIGATION_WORKER_READY='ROCKDEV_ROUTING_READY';
export const OFFLINE_NAVIGATION_PATH=/^\/offline-navigation\/([-a-f0-9]{36})\/(.+)$/u;
/** Resolves a saved asset's bytes, or a complete Response when the status matters. */
export type NavigationAssetReader=(areaId:string,path:string)=>Promise<BodyInit|Response>;
type FetchScope={fetch:typeof fetch;location:{href:string;origin:string}};
export function installOfflineNavigationFetch(readAsset:NavigationAssetReader,scope:FetchScope=globalThis as unknown as FetchScope){
  const networkFetch=scope.fetch.bind(scope);
  scope.fetch=async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,scope.location.href);
    const match=OFFLINE_NAVIGATION_PATH.exec(url.pathname);
    if(match){
      try{const asset=await readAsset(match[1]!,match[2]!);
        return asset instanceof Response?asset:new Response(asset,{headers:{'content-type':match[2]!.endsWith('.json')?'application/json':'application/octet-stream'}});}
      catch(error){return new Response(error instanceof Error?error.message:'Navigation area unavailable',{status:404});}
    }
    if(url.origin===scope.location.origin&&url.pathname.startsWith('/navigation-runtime/'))return networkFetch(input,init);
    throw Error('Offline navigation cannot fetch external graph data');
  };
}
/** Sent once the routewasm worker script has installed its message listener. */
export function announceNavigationWorkerReady(scope:{postMessage(message:unknown):void}=globalThis as unknown as {postMessage(message:unknown):void}){
  scope.postMessage({type:NAVIGATION_WORKER_READY});
}
