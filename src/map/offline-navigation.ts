import {RouteWasmClient} from 'routewasm/client';
import type {NavigationRequest} from './navigation-types.js';
import {NAVIGATION_WORKER_READY} from './offline-navigation-worker.js';
export type NavigationDataset={datasetId:string;runtimeSha256:string;engineVersion:string;coverage:{west:number;south:number;east:number;north:number};assets:readonly {path:string;sha256:string;byteSize:number}[]};
export const navigationCovers=(dataset:NavigationDataset,point:readonly[number,number])=>point[0]>=dataset.coverage.west&&point[0]<=dataset.coverage.east&&point[1]>=dataset.coverage.south&&point[1]<=dataset.coverage.north;
export function abortableNavigation<T>(operation:Promise<T>,signal:AbortSignal):Promise<T>{
 signal.throwIfAborted();return new Promise((resolve,reject)=>{const abort=()=>reject(signal.reason??new DOMException('Navigation stopped','AbortError'));
 signal.addEventListener('abort',abort,{once:true});operation.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
}
export const navigationDigest=async(bytes:BufferSource)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
async function verifyRuntime(response:Response,expected:string){
 if(!response.ok||!response.body||Number(response.headers.get('content-length')??0)>32*1024**2)throw Error('This navigation area needs a compatible app runtime');
 const reader=response.body.getReader(),parts:Uint8Array[]= [];let length=0;
 try{for(;;){const chunk=await reader.read();if(chunk.done)break;length+=chunk.value.byteLength;
   if(length>32*1024**2)throw Error('Navigation runtime exceeds its response bound');parts.push(chunk.value);}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const bytes=new Uint8Array(length);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.byteLength;}
 if(await navigationDigest(bytes)!==expected)throw Error('This navigation area needs a compatible app runtime');
}
export async function offlineNavigationRoute(request:NavigationRequest,signal:AbortSignal,area:{id:string;dataset:NavigationDataset},createWorker:()=>Worker){
 const root='/navigation-runtime/'+area.dataset.runtimeSha256+'/',runtime=await fetch(root+'valhalla_wasm.wasm',{signal});
 await verifyRuntime(runtime,area.dataset.runtimeSha256);
 signal.throwIfAborted();const worker=createWorker(),terminate=()=>worker.terminate();signal.addEventListener('abort',terminate,{once:true});
 try{
  await abortableNavigation(new Promise<void>((resolve,reject)=>{
   const ready=(event:MessageEvent)=>{if(event.data?.type===NAVIGATION_WORKER_READY){cleanup();resolve();}},error=(event:ErrorEvent)=>{cleanup();reject(Error(event.message||'Routing worker could not load'));};
   const cleanup=()=>{worker.removeEventListener('message',ready);worker.removeEventListener('error',error);};worker.addEventListener('message',ready);worker.addEventListener('error',error);
  }),signal);
  const client=new RouteWasmClient({worker}),base=new URL('/offline-navigation/'+area.id+'/',location.origin).href;
  await abortableNavigation(client.init({wasmJsUrl:new URL(root+'valhalla_wasm.js',location.origin),configUrl:base+'config.json',localesUrl:base+'locales',language:request.language,tileUrlTemplate:base+'{tilePath}',tileCompression:'none',datasetId:area.dataset.datasetId,pruneStaleDatasets:false,persistTiles:false,maxTileRetries:3,maxLocalRouteKm:1000,valhallaConfig:{maxCacheMB:128,lruHardControl:true,useConnectivity:false}}),signal);
  const status=JSON.parse(await abortableNavigation(client.call<string>('status','{}'),signal)) as {version?:string};if(status.version!==area.dataset.engineVersion)throw Error('Routing graph and engine versions differ');
  const command={locations:[request.origin,request.destination].map(([lon,lat])=>({lon,lat})),costing:{car:'auto',walking:'pedestrian',cycling:'bicycle'}[request.mode],costing_options:{pedestrian:{max_hiking_difficulty:1}},language:request.language,units:'kilometers',format:'osrm',shape_format:'polyline6',banner_instructions:true,voice_instructions:true};
  const result=await abortableNavigation(client.callDetailed<string>('route',JSON.stringify(command),{retries:3}),signal);
  if(result.meta?.missingTiles?.length)throw Error('This route needs graph coverage outside the downloaded area');
  const bytes=new TextEncoder().encode(result.result);if(bytes.length>4*1024**2)throw Error('Route exceeds its response bound');return bytes;
 }finally{signal.removeEventListener('abort',terminate);terminate();}
}
