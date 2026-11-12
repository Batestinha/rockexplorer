import type {Map as MapLibreMap,RasterTileSource} from 'maplibre-gl';
import {safeMapError,MapResourceError} from './map-resource-error.js';
import {reloadFailedTiles} from './tile-reload.js';
export type RecoverableTile={x:number;y:number;z:number};
export const tileIdentity=({x,y,z}:RecoverableTile)=>`${z}/${x}/${y}`;
type Pending={tile:RecoverableTile;attempt:number;retryAt:number;timer:ReturnType<typeof setTimeout>|undefined;running:boolean};
/** Retrying a precise tile is independent of scene admission and of successes
 * elsewhere. No interval, offscreen work, unbounded queue or auth retries. */
export class VisibleTileRecovery {
  private readonly pending=new Map<string,Pending>();
  private disposed=false;
  constructor(private readonly visible:(tile:RecoverableTile)=>boolean,
    private readonly retry:(tile:RecoverableTile)=>Promise<boolean>,private readonly recovered:(tile:RecoverableTile)=>void){}
  mark(tile:RecoverableTile,retryAfterMs=60000){
    if(this.disposed||!this.visible(tile))return;
    const key=tileIdentity(tile),existing=this.pending.get(key);
    if(existing?.timer!==undefined||existing?.running)return;
    if(!existing&&this.pending.size>=64)return;
    const record=existing??{tile,attempt:0,retryAt:0,timer:undefined,running:false};this.pending.set(key,record);
    const delay=Math.min(300000,Math.max(retryAfterMs,60000*2**Math.min(record.attempt,3)));
    record.retryAt=Date.now()+delay;
    record.timer=setTimeout(()=>{record.timer=undefined;void this.run(key,record);},delay);
  }
  private async run(key:string,record:Pending){
    if(this.disposed||!this.visible(record.tile)){this.clear(key);return;}
    record.running=true;let complete=false;
    try{complete=await this.retry(record.tile);}catch{/* The provider reports a bounded safe failure. */}
    finally{record.running=false;}
    if(this.disposed||this.pending.get(key)!==record)return;
    if(complete){this.clear(key);this.recovered(record.tile);}
    else {record.attempt++;this.mark(record.tile);}
  }
  clear(key:string){const record=this.pending.get(key);if(record?.timer!==undefined)clearTimeout(record.timer);this.pending.delete(key);}
  complete(key:string){if(!this.pending.get(key)?.running)this.clear(key);}
  refresh(){for(const [key,record] of this.pending)if(!this.visible(record.tile))this.clear(key);}
  snapshot(){return [...this.pending.values()].map(({tile,attempt,retryAt,running})=>({...tile,attempt,retryAt,running}));}
  destroy(){this.disposed=true;for(const key of this.pending.keys())this.clear(key);}
}
type TileEvent={sourceId?:string;tile?:{tileID?:{canonical?:RecoverableTile}};error?:unknown};
/** MapLibre handles expiry of partial HTTP 200 tiles natively. Failed HTTP
 * requests for the application's own raster layers need an explicit bounded
 * recovery probe before reloading a source. */
export function attachMapLibreRasterRecovery(map:MapLibreMap,options:{sourcePrefix?:string;partialHeader?:string}={}){
  const sourcePrefix=options.sourcePrefix??'rockdev-raster-',partialHeader=options.partialHeader??'x-rockdev-imagery';
  const sources=new Map<string,VisibleTileRecovery>(),templates=new Map<string,string>(),controllers=new Map<AbortController,{tile:RecoverableTile;sourceId:string}>();let disposed=false;
  const visible=(tile:RecoverableTile,sourceId:string)=>{
    if(disposed||!map.getLayer(sourceId)||!map.getSource(sourceId)||map.getLayoutProperty(sourceId,'visibility')==='none')return false;
    const bounds=map.getBounds(),lat=(row:number)=>Math.atan(Math.sinh(Math.PI*(1-2*row/2**tile.z)))*180/Math.PI;
    return tile.x/2**tile.z*360-180<=bounds.getEast()&&(tile.x+1)/2**tile.z*360-180>=bounds.getWest()&&
      lat(tile.y+1)<=bounds.getNorth()&&lat(tile.y)>=bounds.getSouth();
  };
  const error=(event:TileEvent)=>{
    const sourceId=event.sourceId,tile=event.tile?.tileID?.canonical;
    const failure=safeMapError(event.error),network=event.error instanceof MapResourceError&&['NETWORK','TIMEOUT'].includes(event.error.kind)||
      event.error instanceof Error&&/^(Failed to fetch|NetworkError|Load failed|Network request failed)/iu.test(event.error.message);
    if(!sourceId?.startsWith(sourcePrefix)||!tile||!(network||failure.kind==='HTTP'&&(failure.status??0)>=500))return;
    if(!Number.isInteger(tile.z)||tile.z<0||tile.z>24||!Number.isInteger(tile.x)||!Number.isInteger(tile.y)||tile.x<0||tile.y<0||tile.x>=2**tile.z||tile.y>=2**tile.z)return;
    const source=map.getSource(sourceId) as RasterTileSource|undefined,template=source?.tiles?.[0];
    if(!template?.startsWith(window.location.origin+'/api/'))return;
    let recovery=sources.get(sourceId);
    if(recovery&&templates.get(sourceId)!==template){recovery.destroy();sources.delete(sourceId);recovery=undefined;
      for(const [controller,request] of controllers)if(request.sourceId===sourceId)controller.abort();}
    if(!recovery){recovery=new VisibleTileRecovery(t=>visible(t,sourceId),async target=>{
      if(controllers.size>=4)return false;
      const abort=new AbortController(),timeout=setTimeout(()=>abort.abort(),20000);controllers.set(abort,{tile:target,sourceId});
      try{
        const response=await fetch(template.replaceAll('{z}',String(target.z)).replaceAll('{x}',String(target.x)).replaceAll('{y}',String(target.y)),
          {credentials:'same-origin',redirect:'error',signal:abort.signal});
        const complete=response.ok&&response.headers.get(partialHeader)!=='partial';
        await response.body?.cancel();
        if(response.status===401||response.status===403)sources.get(sourceId)?.clear(`${target.z}/${target.x}/${target.y}`);
        return complete;
      }finally{clearTimeout(timeout);controllers.delete(abort);}
    },target=>{const current=map.getSource(sourceId) as RasterTileSource|undefined;
      // Reload just the recovered tile: reloading the whole source redrew every imagery tile and made
      // the failed ones drawable with no image, which aborted frames (see tile-reload.ts).
      if(current?.tiles?.[0]===template&&visible(target,sourceId))reloadFailedTiles(map,sourceId,[target]);});sources.set(sourceId,recovery);templates.set(sourceId,template);}
    recovery.mark(tile,safeMapError(event.error).retryAfterMs);
  };
  const refresh=()=>{for(const [id,recovery] of sources){const current=map.getSource(id) as RasterTileSource|undefined;
    if(!current||current.tiles?.[0]!==templates.get(id)){recovery.destroy();sources.delete(id);templates.delete(id);}else recovery.refresh();}
    for(const [controller,{tile,sourceId}] of controllers)if(!sources.has(sourceId)||!visible(tile,sourceId))controller.abort();};
  map.on('error',error);map.on('moveend',refresh);map.on('styledata',refresh);
  return()=>{disposed=true;map.off('error',error);map.off('moveend',refresh);map.off('styledata',refresh);
    for(const recovery of sources.values())recovery.destroy();for(const controller of controllers.keys())controller.abort();sources.clear();};
}
