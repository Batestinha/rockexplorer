import type {Map as LibreMap} from 'maplibre-gl';
type Failure={source:string;tile:string;kind:'auth'|'temporary'|'invalid'};
type ResourceEvent={sourceId?:string;sourceDataType?:string;tile?:{tileID?:{canonical?:{z:number;x:number;y:number}}};error?:unknown};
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
/** Per-source/tile failures disappear only on recovery, removal or an explicit retry.
 * Raw URLs and provider errors never enter the interface. */
export class MapHealth {
  readonly failures=new Map<string,Failure>();
  fail(event:ResourceEvent){const failure=mapFailure(event);if(!failure)return;const key=failure.source+':'+failure.tile;if(this.failures.size<64||this.failures.has(key))this.failures.set(key,failure);}
  recovered(event:ResourceEvent){if(!event.sourceId||event.sourceDataType!=='content')return;const tile=event.tile?.tileID?.canonical;
    if(tile)this.failures.delete(`${event.sourceId}:${tile.z}/${tile.x}/${tile.y}`);
    this.failures.delete(event.sourceId+':source');
  }
  retain(sources:ReadonlySet<string>){for(const [key,failure] of this.failures)if(!sources.has(failure.source))this.failures.delete(key);}
}
export function installMapHealth(map:LibreMap,t:(key:string)=>string){
  const model=new MapHealth(),root=map.getContainer(),notice=root.ownerDocument.createElement('div'),label=root.ownerDocument.createElement('span'),retry=root.ownerDocument.createElement('button');
  notice.className='rockexplorer-map-health';notice.setAttribute('role','status');notice.hidden=true;retry.type='button';retry.textContent=t('Retry');notice.append(label,retry);root.append(notice);
  const visibleSources=()=>new Set((map.getStyle()?.layers??[]).filter(layer=>layer.layout?.visibility!=='none'&&'source' in layer).map(layer=>('source' in layer?layer.source:'') as string));
  const render=()=>{model.retain(visibleSources());notice.hidden=!model.failures.size;const auth=[...model.failures.values()].some(f=>f.kind==='auth');
    label.textContent=t(auth?'Map access expired. Sign in again to reload the layers.':'Some visible map tiles are temporarily unavailable.');retry.hidden=auth;};
  let timer:ReturnType<typeof setTimeout>|undefined;
  const failed=(event:ResourceEvent)=>{model.fail(event);clearTimeout(timer);timer=setTimeout(render,700);};
  const recovered=(event:ResourceEvent)=>{model.recovered(event);render();};
  const reload=()=>{
    const ids=new Set([...model.failures.values()].filter(f=>f.kind!=='auth').map(f=>f.source));
    for(const id of ids){const source=map.getSource(id) as unknown as {tiles?:string[];url?:string;setTiles?:(tiles:string[])=>void;setUrl?:(url:string)=>void}|undefined;
      if(source?.tiles&&source.setTiles)source.setTiles([...source.tiles]);else if(source?.url&&source.setUrl)source.setUrl(source.url);}
  };
  retry.addEventListener('click',reload);map.on('error',failed);map.on('sourcedata',recovered);map.on('styledata',render);
  return()=>{clearTimeout(timer);retry.removeEventListener('click',reload);map.off('error',failed);map.off('sourcedata',recovered);map.off('styledata',render);notice.remove();};
}
