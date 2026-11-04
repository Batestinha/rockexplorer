import {planTiles} from './primitives.js';
/** Saving a map area for offline use: which tiles an area needs at a detail level,
 * how big the download is, whether the browser can hold it, and the download run
 * itself with integrity checks and resume. Applications supply their sources, any
 * extra assets (records, media, navigation graphs) and the store that keeps bytes. */
export type OfflineAsset={url:string;fetchUrl?:string|undefined;sha?:string|undefined;bytes?:number|undefined};
export type OfflineTileSource={id:string;minzoom:number;maxzoom:number};
export const OFFLINE_ASSET_LIMIT=12000;
export const OFFLINE_DOWNLOAD_LIMIT_BYTES=1024**3;
export const OFFLINE_ASSET_SIZE_LIMIT=64*1024*1024;
export const OFFLINE_ESTIMATED_TILE_BYTES=80_000;
/** Every tile of every source over every part of the area, up to the asset limit. */
export function planOfflineTiles<S extends OfflineTileSource>(sources:readonly S[],parts:readonly (readonly number[])[],detail:number,tileUrl:(source:S,z:number,x:number,y:number)=>string):OfflineAsset[]{
  const assets:OfflineAsset[]=[],seen=new Set<string>();
  for(const source of sources)for(const part of parts)for(const tile of planTiles([part[0]!,part[1]!,part[2]!,part[3]!],Math.max(0,source.minzoom),Math.min(detail,source.maxzoom),OFFLINE_ASSET_LIMIT)){
    const url=tileUrl(source,tile.z,tile.x,tile.y);if(seen.has(url))continue;seen.add(url);assets.push({url});
    if(assets.length>OFFLINE_ASSET_LIMIT)throw Error('Choose a smaller area or lower detail');
  }
  return assets;
}
export const offlineDownloadBytes=(assets:readonly OfflineAsset[])=>assets.reduce((n,a)=>n+(a.bytes??OFFLINE_ESTIMATED_TILE_BYTES),0);
/** The download must stay under the pack limit and fit the browser's remaining storage. */
export async function assertOfflineCapacity(bytes:number,storage:Pick<StorageManager,'estimate'>|undefined=globalThis.navigator?.storage){
  if(bytes>OFFLINE_DOWNLOAD_LIMIT_BYTES)throw Error('Choose a smaller area to keep this download under 1 GB');
  const estimate=await storage?.estimate().catch(()=>undefined);
  if(estimate?.quota&&bytes>estimate.quota-(estimate.usage??0))throw Error('Not enough device storage for this area');
}
export type StoredOfflineResponse={status:number;type:string;bytes:Uint8Array};
/** Where an application keeps downloaded bytes, under the asset's URL. */
export interface OfflineAssetStore {has(url:string):Promise<boolean>;put(url:string,response:StoredOfflineResponse):Promise<void>}
export type OfflineDownloadProgress={done:number;total:number;bytes:number};
const digest=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),x=>x.toString(16).padStart(2,'0')).join('');
/** Fetches what the store does not have yet, in order, verifying size and SHA-256
 * (from the asset or the x-content-sha256 header). Stops at the first failure so a
 * retry resumes; `onProgress` reports after every asset. */
export async function downloadOfflineAssets(assets:readonly OfflineAsset[],store:OfflineAssetStore,options:{signal?:AbortSignal|undefined;onProgress?:((progress:OfflineDownloadProgress)=>void|Promise<void>)|undefined;fetch?:typeof fetch|undefined;timeoutMs?:number|undefined;start?:OfflineDownloadProgress|undefined}={}):Promise<OfflineDownloadProgress>{
  const request=options.fetch??globalThis.fetch,progress:OfflineDownloadProgress={done:0,total:assets.length,bytes:options.start?.bytes??0};
  for(const [index,asset] of assets.entries()){
    options.signal?.throwIfAborted();
    if(!await store.has(asset.url)){
      const response=await request(asset.fetchUrl??asset.url,{credentials:'same-origin',redirect:'error',cache:'no-store',signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(options.timeoutMs??60000)]):AbortSignal.timeout(options.timeoutMs??60000)});
      if(!response.ok)throw Error(`Download interrupted (${response.status}). Retry to resume.`);
      if(response.headers.get('x-rockdev-imagery')==='partial'){await response.body?.cancel().catch(()=>undefined);throw Error('Imagery is incomplete in this area. Retry the download when the source recovers.');}
      const expected=asset.sha??response.headers.get('x-content-sha256'),bytes=new Uint8Array(await response.arrayBuffer());
      if(bytes.length>OFFLINE_ASSET_SIZE_LIMIT||asset.bytes!==undefined&&bytes.length!==asset.bytes||response.status!==204&&(!expected||await digest(bytes)!==expected))throw Error('Downloaded file integrity check failed');
      await store.put(asset.url,{status:response.status,type:response.headers.get('content-type')??'application/octet-stream',bytes});
      progress.bytes+=bytes.length;
    }
    progress.done=index+1;await options.onProgress?.({...progress});
  }
  return progress;
}
