import type {NavigationProvider} from './navigation-controller.js';
import type {NavigationRequest} from './navigation-types.js';
import {navigationCovers,offlineNavigationRoute,type NavigationDataset} from './offline-navigation.js';

/** A rejected or failed HTTP exchange with the application's authenticated route API. */
export class RouteTransportError extends Error {
  constructor(readonly status:number,message=`Route request failed with HTTP ${status}`){super(message);this.name='RouteTransportError';}
}
/** A route answer that exceeds its bound is final: saved data is not asked for a smaller one. */
export class RouteBoundError extends Error {
  constructor(){super('Route exceeds its response bound');this.name='RouteBoundError';}
}
export const ROUTE_RESPONSE_BOUND=4*1024**2;
/** The online attempt gives up well before the whole calculation does, leaving time for saved data. */
export const ONLINE_ROUTE_TIMEOUT_MS=20_000;
export const ROUTE_TIMEOUT_MS=90_000;
/** Transport-level failures that downloaded navigation data may answer instead. */
const RETRYABLE_STATUSES=new Set([408,429,502,503,504]);

/** Reads a route response without trusting content-length. */
export async function boundedRouteBytes(response:Response):Promise<Uint8Array>{
  if(!response.body)throw Error('Routing returned no response');
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let length=0;
  try{for(;;){const chunk=await reader.read();if(chunk.done)break;length+=chunk.value.length;
    if(length>ROUTE_RESPONSE_BOUND)throw new RouteBoundError();chunks.push(chunk.value);}}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}

export type NavigationArea<D extends NavigationDataset=NavigationDataset>={id:string;dataset:D};
/** Downloaded navigation data, in whatever store the application keeps it. */
export interface NavigationStore<D extends NavigationDataset=NavigationDataset> {
  areas():Promise<readonly NavigationArea<D>[]>;
  /** Verify the saved graph before a cold engine starts; reject on missing or damaged data. */
  verify(area:NavigationArea<D>,signal:AbortSignal):Promise<void>;
  /** A module worker that loads routewasm and serves this area's assets. */
  createWorker(area:NavigationArea<D>):Worker;
}
/** What an application contributes: connectivity, its authenticated route call and its saved data. */
export interface NavigationTransport<D extends NavigationDataset=NavigationDataset> {
  online():boolean;
  /** POST the request to the application's route API. Reject with RouteTransportError for an HTTP failure. */
  requestRoute(request:NavigationRequest,signal:AbortSignal):Promise<Uint8Array>;
  offline?:NavigationStore<D>|undefined;
}

/** Shared routing policy: online first while connected, then verified saved data.
 * Authorization and request errors are reported as they are; only transport
 * failures fall through to downloaded areas. One route at a time per provider. */
export function createNavigationProvider<D extends NavigationDataset>(transport:NavigationTransport<D>):NavigationProvider {
  let active:AbortController|undefined;
  const stop=()=>{active?.abort();active=undefined;};
  return {stop,async route(request:NavigationRequest,caller:AbortSignal){
    stop();const controller=new AbortController();active=controller;
    const signal=AbortSignal.any([caller,controller.signal,AbortSignal.timeout(ROUTE_TIMEOUT_MS)]);
    try{
      let onlineFailure:Error|undefined;
      if(transport.online()){
        try{
          const bytes=await transport.requestRoute(request,AbortSignal.any([signal,AbortSignal.timeout(ONLINE_ROUTE_TIMEOUT_MS)]));
          if(bytes.byteLength>ROUTE_RESPONSE_BOUND)throw new RouteBoundError();
          return bytes;
        }catch(error){
          signal.throwIfAborted();
          if(error instanceof RouteBoundError)throw error;
          if(error instanceof RouteTransportError){
            if(error.status===401)throw Error('Sign in again to calculate a route.');
            if(error.status===403)throw Error('You do not have permission to calculate routes.');
            if(error.status===422)throw Error('No route is available. Check the selected points and travel mode.');
            if(!RETRYABLE_STATUSES.has(error.status))throw Error('Route calculation failed. Please try again.');
          }
          onlineFailure=Error('Online routing is unavailable and this area is not downloaded');
        }
      }
      signal.throwIfAborted();
      const store=transport.offline,areas=store?await store.areas():[];
      const area=areas.find(item=>navigationCovers(item.dataset,request.origin)&&navigationCovers(item.dataset,request.destination));
      if(!store||!area)throw onlineFailure??Error('Download navigation data covering both points before routing offline');
      await store.verify(area,signal);
      return await offlineNavigationRoute(request,signal,area,()=>store.createWorker(area));
    }finally{if(active===controller)active=undefined;}
  }};
}
