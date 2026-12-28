import type {Map as LibreMap} from 'maplibre-gl';
import {inViewTileKeys,reloadFailedTiles} from './tile-reload.js';
type Failure={source:string;tile:string;kind:'auth'|'temporary'|'invalid'};
type ResourceEvent={sourceId?:string;sourceDataType?:string;tile?:{state?:string;aborted?:boolean;tileID?:{canonical?:{z:number;x:number;y:number}}};error?:unknown};
export type HealthViewport={west:number;south:number;east:number;north:number};
export function tileInViewport(tile:string,bounds:HealthViewport):boolean{
  if(tile==='source')return true;
  const [z,x,y]=tile.split('/').map(Number) as [number,number,number],n=2**z;
  const west=x/n*360-180,east=(x+1)/n*360-180;
  const latitude=(row:number)=>Math.atan(Math.sinh(Math.PI*(1-2*row/n)))*180/Math.PI;
  if(latitude(y+1)>bounds.north||latitude(y)<bounds.south)return false;
  // Wrapped worlds can cross the antimeridian or use longitudes outside ±180.
  const right=bounds.east<bounds.west?bounds.east+360:bounds.east;
  const wrap=Math.floor((bounds.west-west)/360);
  return [wrap,wrap+1].some(k=>east+k*360>=bounds.west&&west+k*360<=right);
}
export function mapFailure(event:ResourceEvent):Failure|undefined {
  const error=event.error as {name?:string;status?:number;statusCode?:number;kind?:string;message?:string}|undefined;
  if(!event.sourceId||!error||error.name==='AbortError'||error.kind==='ABORT'||error.kind==='OFFLINE_MISS')return;
  const status=error.status??error.statusCode;
  // Missing vector tiles and cancelled camera requests are normal coverage boundaries.
  if(status===404||status===204||/abort|cancel/iu.test(error.message??''))return;
  const tile=event.tile?.tileID?.canonical;
  return {source:event.sourceId,tile:tile?`${tile.z}/${tile.x}/${tile.y}`:'source',
    kind:status===401||status===403||error.kind==='AUTH'?'auth':error.kind==='DECODE'?'invalid':'temporary'};
}
/** A retry only clears the failure after recovery or removal from the view.
 * Raw URLs and provider errors never enter the interface. */
export class MapHealth {
  readonly failures=new Map<string,Failure>();
  fail(event:ResourceEvent){const failure=mapFailure(event);if(!failure)return;const key=failure.source+':'+failure.tile;if(this.failures.size<64||this.failures.has(key))this.failures.set(key,failure);}
  recovered(event:ResourceEvent){
    const {sourceId,sourceDataType,tile}=event;
    if(!sourceId||tile?.aborted)return;
    const id=tile?.tileID?.canonical;
    // MapLibre 5 sends successful tile loads as sourcedata with tile.state
    // "loaded" and no sourceDataType. Source content events are separate.
    if(id){
      if(tile?.state==='loaded'||(tile?.state===undefined&&sourceDataType==='content'))
        this.failures.delete(`${sourceId}:${id.z}/${id.x}/${id.y}`);
    }else if(sourceDataType==='content')this.failures.delete(sourceId+':source');
  }
  retain(sources:ReadonlySet<string>,bounds?:HealthViewport,tiles?:(source:string)=>ReadonlySet<string>|undefined){
    const live=new Map<string,ReadonlySet<string>|undefined>();
    for(const [key,{source,tile}] of this.failures){
      if(!sources.has(source)||bounds&&!tileInViewport(tile,bounds)){this.failures.delete(key);continue;}
      if(tile==='source'||!tiles)continue;
      if(!live.has(source))live.set(source,tiles(source));
      if(live.get(source)?.has(tile)===false)this.failures.delete(key);
    }
  }
}
// A slow imagery provider usually recovers by itself: try again quietly for about two minutes before saying anything.
const AUTOMATIC_RETRY_SECONDS=[3,8,15,30,60],SHOWN_RETRY_SECONDS=60;
export function healthMessage(failures:readonly Failure[]){
  if(failures.some(f=>f.kind==='auth'))return 'Map access expired. Sign in again to reload the layers.';
  return failures.length&&failures.every(f=>f.source.endsWith('ortofotos'))?'The orthophoto service is slow right now. Retrying automatically.':'Some visible map tiles are temporarily unavailable.';
}
export function installMapHealth(map:LibreMap,t:(key:string)=>string){
  const model=new MapHealth(),root=map.getContainer(),notice=root.ownerDocument.createElement('div'),label=root.ownerDocument.createElement('span'),retry=root.ownerDocument.createElement('button');
  const failedSources=new Map<string,string>();
  const sourceKey=(id:string)=>{const source=map.getSource(id) as {url?:string;tiles?:string[]}|undefined;
    return JSON.stringify([source?.url??null,source?.tiles??null]);};
  notice.className='rockexplorer-map-health';notice.setAttribute('role','status');notice.hidden=true;retry.type='button';retry.textContent=t('Retry');notice.append(label,retry);root.append(notice);
  // getStyle() serializes every layer: reuse it until the style or zoom changes, never once per tile.
  let visible:{zoom:number;sources:Set<string>}|undefined;
  // A busy moment clears by itself: load failed tiles again before bothering anyone.
  let automaticRetries=0,retryTimer:ReturnType<typeof setTimeout>|undefined;
  const readVisibleSources=()=>new Set((map.getStyle()?.layers??[]).filter(layer=>layer.layout?.visibility!=='none'&&'source' in layer&&map.getZoom()>=(layer.minzoom??0)&&map.getZoom()<(layer.maxzoom??25)).map(layer=>('source' in layer?layer.source:'') as string));
  const visibleSources=()=>{const zoom=map.getZoom();if(visible?.zoom!==zoom)visible={zoom,sources:readVisibleSources()};return visible.sources;};
  const render=()=>{
    if(!model.failures.size&&notice.hidden&&!retryTimer&&!automaticRetries&&!failedSources.size)return;
    if(model.failures.size){
      const b=map.getBounds();
      model.retain(visibleSources(),{west:b.getWest(),east:b.getEast(),south:b.getSouth(),north:b.getNorth()},id=>inViewTileKeys(map,id));
    }
    if(!model.failures.size){
      automaticRetries=0;clearTimeout(retryTimer);retryTimer=undefined;
      failedSources.clear();notice.hidden=true;return;
    }
    const auth=[...model.failures.values()].some(f=>f.kind==='auth');
    if(auth){clearTimeout(retryTimer);retryTimer=undefined;}
    else if(automaticRetries<AUTOMATIC_RETRY_SECONDS.length){
      if(!retryTimer)retryTimer=setTimeout(()=>{retryTimer=undefined;automaticRetries++;reload();},AUTOMATIC_RETRY_SECONDS[automaticRetries]!*1000);
      if(!notice.hidden)notice.hidden=true;return;
    }
    else if(!retryTimer)retryTimer=setTimeout(()=>{retryTimer=undefined;reload();},SHOWN_RETRY_SECONDS*1000);
    if(notice.hidden)notice.hidden=false;
    const message=t(healthMessage([...model.failures.values()]));
    if(label.textContent!==message)label.textContent=message;if(retry.hidden!==auth)retry.hidden=auth;};
  let timer:ReturnType<typeof setTimeout>|undefined;
  const failed=(event:ResourceEvent)=>{model.fail(event);if(event.sourceId&&mapFailure(event))failedSources.set(event.sourceId,sourceKey(event.sourceId));clearTimeout(timer);timer=setTimeout(render,700);};
  const recovered=(event:ResourceEvent)=>{
    const before=model.failures.size;
    if(!before)return;
    model.recovered(event);
    if(model.failures.size===before)return;
    clearTimeout(timer);
    if(model.failures.size)timer=setTimeout(render,700);
    else render();
  };
  const styleChanged=()=>{visible=undefined;
    // A replacement style can reuse a source ID with entirely different tiles.
    // Its health must not inherit a failure from the previous tile generation.
    for(const [source,key] of failedSources)if(sourceKey(source)!==key){
      for(const [id,failure] of model.failures)if(failure.source===source)model.failures.delete(id);
      failedSources.delete(source);
    }
    render();
  };
  const reload=()=>{
    const failed=new Map<string,Set<string>>();
    for(const failure of model.failures.values())if(failure.kind!=='auth')failed.set(failure.source,new Set([...(failed.get(failure.source)??[]),failure.tile]));
    for(const [id,tiles] of failed){
      // Only the failed tiles load again, kept out of the draw list until their pixels arrive.
      // Reloading the whole source made errored tiles drawable with no image, which aborted
      // every frame: the map flashed to its bare basemap while a provider was slow (2026-11-12).
      const coordinates=[...tiles].filter(tile=>tile!=='source').map(tile=>{const [z,x,y]=tile.split('/').map(Number);return {z:z!,x:x!,y:y!};});
      if(coordinates.length)reloadFailedTiles(map,id,coordinates);
      if(!tiles.has('source'))continue;
      // A failure of the source itself (its TileJSON) has no tile to retry: load the source again,
      // after taking its errored tiles out of the draw list.
      reloadFailedTiles(map,id);
      const source=map.getSource(id) as unknown as {tiles?:string[];url?:string;setTiles?:(tiles:string[])=>void;setUrl?:(url:string)=>void}|undefined;
      if(source?.url&&source.setUrl)source.setUrl(source.url);else if(source?.tiles&&source.setTiles)source.setTiles([...source.tiles]);
    }
  };
  retry.addEventListener('click',reload);map.on('error',failed);map.on('sourcedata',recovered);map.on('styledata',styleChanged);map.on('moveend',render);map.on('idle',render);
  return()=>{clearTimeout(timer);clearTimeout(retryTimer);retry.removeEventListener('click',reload);map.off('error',failed);map.off('sourcedata',recovered);map.off('styledata',styleChanged);map.off('moveend',render);map.off('idle',render);notice.remove();};
}
