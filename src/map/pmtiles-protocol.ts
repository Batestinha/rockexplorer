import {PMTiles,Protocol,EtagMismatch,type RangeResponse,type Source} from 'pmtiles';
import type {AddProtocolAction} from 'maplibre-gl';
import {MapResourceError,httpMapError,safeMapError,transientMapError,abortMapRequest,mapWithAbort} from './map-resource-error.js';
import {displayTerrainImage} from './display-terrain-png.js';
/** The `pmtiles://` map protocol for both applications: online archives read through
 * HTTP ranges that are persisted for offline use, and offline bundles read from a
 * file on the device. Archives are keyed by URL and source version so a replaced
 * archive never serves saved bytes of the old one. */
const RANGE_CACHE='topomare-rockdev-pmtiles-ranges-v1';
const MAXIMUM_RANGE_BYTES=32*1024*1024;
const SAVED_RANGE_LOOKUP_MS=250;
export async function readExactRange(response:Response,expectedBytes:number,signal?:AbortSignal):Promise<ArrayBuffer>{
  const declared=response.headers.get('content-length');
  if(declared!==null&&Number(declared)!==expectedBytes)throw new MapResourceError('INVALID_RANGE');
  if(!response.body)throw new MapResourceError('INVALID_RANGE');
  const reader=response.body.getReader();
  const result=new Uint8Array(expectedBytes);
  let offset=0;
  try{
    while(true){
      const next=await(signal?mapWithAbort(reader.read(),signal):reader.read());
      if(next.done)break;
      if(offset+next.value.byteLength>expectedBytes)throw new MapResourceError('INVALID_RANGE');
      result.set(next.value,offset);
      offset+=next.value.byteLength;
    }
  }catch(error){void reader.cancel().catch(()=>undefined);throw error;}finally{reader.releaseLock();}
  if(offset!==expectedBytes)throw new MapResourceError('INVALID_RANGE');
  return result.buffer;
}
/** Ranges of an online archive, persisted so a saved map keeps working offline. */
export class PersistentRangeSource implements Source {
  constructor(private readonly url:string,private readonly sourceVersion:string){}
  getKey():string{return this.url;}
  async getBytes(offset:number,length:number,signal?:AbortSignal,etag?:string):Promise<RangeResponse>{
    signal=signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||length>MAXIMUM_RANGE_BYTES)
      throw new Error('PMTiles requested an invalid or oversized byte range');
    abortMapRequest(signal);
    // Persistence is optional while online. CacheStorage can be unavailable,
    // full, or blocked; none of those may discard a valid network response.
    const openedCache=mapWithAbort(Promise.resolve().then(()=>caches.open(RANGE_CACHE)),signal).catch(()=>undefined);
    const cacheRequest=new Request(this.cacheKey(offset,length));
    let networkError:MapResourceError|undefined;
    if(navigator.onLine){
      // Bytes saved under the etag the archive just reported are the same bytes the network would
      // return. The header read at offset 0 stays on the network: the PMTiles client rereads it after
      // an etag mismatch, so that is how a replaced archive stops matching what was saved.
      if(etag&&offset>0){
        const saved=await this.readSavedForEtag(openedCache,cacheRequest,length,etag,signal);
        if(saved)return saved;
      }
      try{
        const headers=new Headers({range:`bytes=${offset}-${offset+length-1}`});
        if(etag)headers.set('if-match',etag);
        const response=await fetch(this.url,{headers,redirect:'error',...(signal?{signal}:{})});
        if(response.status===412||response.status===416){await response.body?.cancel();throw new EtagMismatch('Map archive changed');}
        if(response.status!==206){await response.body?.cancel();throw httpMapError(response.status);}
        const returnedEtag=response.headers.get('etag')??undefined;
        if(etag&&returnedEtag!==etag){await response.body?.cancel();throw new EtagMismatch('Map archive changed');}
        const range=/^bytes (\d+)-(\d+)\/(\d+)$/u.exec(response.headers.get('content-range')??'');
        const start=Number(range?.[1]),end=Number(range?.[2]),total=Number(range?.[3]);
        if(!range||![start,end,total].every(Number.isSafeInteger)||start!==offset||end<start||total<=end||end!==Math.min(offset+length-1,total-1)){
          await response.body?.cancel();throw new MapResourceError('INVALID_RANGE');
        }
        const bytes=await readExactRange(response,end-start+1,signal);
        abortMapRequest(signal);
        // Optional persistence must not delay valid online bytes, even if the
        // browser's CacheStorage is blocked rather than explicitly rejecting.
        void openedCache.then(cache=>cache?.put(cacheRequest,new Response(bytes,{headers:{
          'content-type':'application/octet-stream','content-range':response.headers.get('content-range')!,...(returnedEtag?{etag:returnedEtag}:{}),
        }}))).catch(()=>undefined);
        return {data:bytes,...(returnedEtag?{etag:returnedEtag}:{})};
      }catch(error){
        abortMapRequest(signal);
        if(error instanceof EtagMismatch||!transientMapError(error))throw error;
        networkError=safeMapError(error);
      }
    }
    const cache=await mapWithAbort(openedCache,signal);
    const cached=cache?await mapWithAbort(cache.match(cacheRequest),signal).catch(()=>undefined):undefined;
    abortMapRequest(signal);
    if(!cached)throw networkError??new MapResourceError('OFFLINE_MISS');
    const cachedEtag=cached.headers.get('etag')??undefined;
    if(etag&&cachedEtag!==etag){await cached.body?.cancel();throw new EtagMismatch('Saved map archive changed');}
    const savedRange=/^bytes (\d+)-(\d+)\/(\d+)$/u.exec(cached.headers.get('content-range')??'');
    const expected=savedRange?Number(savedRange[2])-Number(savedRange[1])+1:length;
    if(savedRange&&(Number(savedRange[1])!==offset||expected<1||expected>length))throw new MapResourceError('INVALID_RANGE');
    return {data:await readExactRange(cached,expected,signal),...(cached.headers.get('etag')?{etag:cached.headers.get('etag')!}:{})};
  }
  /** A saved copy may only ever save time: a slow, blocked or unusable cache falls through to the network. */
  private async readSavedForEtag(openedCache:Promise<Cache|undefined>,cacheRequest:Request,length:number,etag:string,signal:AbortSignal):Promise<RangeResponse|undefined>{
    const read=async():Promise<RangeResponse|undefined>=>{
      try{
        const cached=await(await openedCache)?.match(cacheRequest);
        if(!cached)return undefined;
        const range=/^bytes (\d+)-(\d+)\/(\d+)$/u.exec(cached.headers.get('content-range')??''),expected=range?Number(range[2])-Number(range[1])+1:0;
        if(cached.headers.get('etag')!==etag||expected<1||expected>length){void cached.body?.cancel().catch(()=>undefined);return undefined;}
        return {data:await readExactRange(cached,expected,signal),etag};
      }catch{return undefined;}
    };
    let timer:ReturnType<typeof setTimeout>|undefined;
    const saved=await Promise.race([read(),new Promise<undefined>(resolve=>{timer=setTimeout(()=>resolve(undefined),SAVED_RANGE_LOOKUP_MS);})]);
    clearTimeout(timer);abortMapRequest(signal);
    return saved;
  }
  private cacheKey(offset:number,length:number):string{
    const key=new URL(this.url);
    key.searchParams.set('rockdev-offline-source',this.sourceVersion);
    key.searchParams.set('rockdev-offline-range',`${offset}-${length}`);
    return key.href;
  }
}
/** A PMTiles archive stored inside a file on the device, such as an offline bundle entry. */
export class FileRangeSource implements Source {
  constructor(private readonly key:string,private readonly file:Blob,private readonly start:number,private readonly byteSize:number){}
  getKey():string{return this.key;}
  async getBytes(offset:number,length:number):Promise<RangeResponse>{
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||length>MAXIMUM_RANGE_BYTES||offset+length>this.byteSize)
      throw new Error('Offline bundle PMTiles requested an invalid byte range');
    const data=await this.file.slice(this.start+offset,this.start+offset+length).arrayBuffer();
    if(data.byteLength!==length)throw new Error('Offline bundle PMTiles range was truncated');
    return {data};
  }
}
// Catalog descriptors already carry layer names, bounds and attribution.
const protocol=new Protocol({metadata:false});
const displayTerrariumArchives=new Set<string>();
const mapTile:AddProtocolAction=async(request,controller)=>{
  const response=await protocol.tilev4(request,controller);
  // PMTiles returns null for an absent raster tile. MapLibre 5's image queue
  // never settles null images; its supported 404 path marks the tile absent
  // and can overzoom a real ancestor. Never fabricate imagery or elevations.
  if(response.data===null)throw new MapResourceError('HTTP',404);
  const archive=/^pmtiles:\/\/(.+)\/\d+\/\d+\/\d+(?:\.[a-z]+)?$/u.exec(request.url)?.[1];
  if(archive&&displayTerrariumArchives.has(archive)&&response.data instanceof Uint8Array){
    const image=await displayTerrainImage(response.data,controller.signal);
    if(controller.signal.aborted){image.close();abortMapRequest(controller.signal);}
    return {data:image,...(response.cacheControl?{cacheControl:response.cacheControl}:{}),...(response.expires?{expires:response.expires}:{})};
  }
  return {data:response.data,...(response.cacheControl?{cacheControl:response.cacheControl}:{}),...(response.expires?{expires:response.expires}:{})};
};
let installed=false;
const archives=new Map<string,PMTiles>();
const bundleKeys=new Set<string>();
const archiveKey=(url:string,sourceVersion:string)=>`${sourceVersion}\u0000${url}`;
/** Registers the protocol once and the online archive under its version. */
export function installPersistentPmtilesProtocol(addProtocol:(scheme:string,handler:AddProtocolAction)=>void,url:string,sourceVersion:string,displayTerrarium=false):PMTiles{
  if(displayTerrarium)displayTerrariumArchives.add(url);
  if(!installed){addProtocol('pmtiles',mapTile);installed=true;}
  const key=archiveKey(url,sourceVersion);
  let archive=archives.get(key);
  if(!archive){archive=new PMTiles(new PersistentRangeSource(url,sourceVersion));protocol.add(archive);archives.set(key,archive);}
  return archive;
}
/** The online archive for direct reads, such as sampling values, without the map protocol. */
export function openPersistentPmtiles(url:string,sourceVersion:string):PMTiles{
  const key=archiveKey(url,sourceVersion);
  let archive=archives.get(key);
  if(!archive){archive=new PMTiles(new PersistentRangeSource(url,sourceVersion));archives.set(key,archive);}
  return archive;
}
export type BundleArchive={url:string;sourceVersion:string;archive:PMTiles};
/** An offline bundle's archives replace the previous bundle's as a whole, so the map
 * never mixes two bundles; online archives of other sources stay registered. */
export function replaceBundleArchives(entries:readonly BundleArchive[]):void{
  for(const key of bundleKeys){const url=key.slice(key.indexOf('\u0000')+1);archives.delete(key);protocol.tiles.delete(url);}
  bundleKeys.clear();
  for(const {url,sourceVersion,archive} of entries){const key=archiveKey(url,sourceVersion);protocol.add(archive);archives.set(key,archive);bundleKeys.add(key);}
}
export const bundleArchiveFile=(key:string,file:Blob,start:number,byteSize:number)=>new PMTiles(new FileRangeSource(key,file,start,byteSize));
