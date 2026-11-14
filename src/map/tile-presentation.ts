import type {AddProtocolAction} from 'maplibre-gl';
import {displayTerrainImage} from './display-terrain-png.js';

export type TilePresentation='vector'|'raster'|'display-terrain';
export function isDisplayTerrain(source:{sourceId?:string;id?:string;encoding?:string;terrainPurpose?:string}){
  return (source.sourceId??source.id)==='dgt-mainland-topographic-terrain'&&source.encoding==='terrarium'&&source.terrainPurpose==='VISUALIZATION';
}
// Shared browser delivery version; source archives and warmed cache keys stay immutable.
export const IMAGERY_DELIVERY_VERSION=20261114;
export function imageryTileRefresh(tiles:string,refresh:number){
  const value='recovery='+(IMAGERY_DELIVERY_VERSION+refresh);
  return /[?&]recovery=\d+/u.test(tiles)?tiles.replace(/recovery=\d+/u,value):tiles+(tiles.includes('?')?'&':'?')+value;
}
export function presentationTileUrl(url:string,kind:TilePresentation){
  return `rockexplorer-tile://${kind}/${kind==='raster'&&/\/ortofotos\//u.test(url)?imageryTileRefresh(url,0):url}`;
}
export class MapTileError extends Error {
  constructor(readonly status:number,message='Map tile request failed'){super(message);this.name='MapTileError';}
}
/** A missing raster has no image to decode. Use the renderer's absent-tile
 * result so it can use a real ancestor without reporting a decode failure. */
export const explorerTileProtocol:AddProtocolAction=async(request,controller)=>{
  const match=/^rockexplorer-tile:\/\/(vector|raster|display-terrain)\/(https?:\/\/.+)$/u.exec(request.url);
  if(!match)throw new MapTileError(400,'Invalid map tile URL');
  const kind=match[1] as TilePresentation,target=new URL(match[2]!);
  if(target.origin!==location.origin)throw new MapTileError(400,'Map tile origin is not admitted');
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
  const response=await fetch(target,{signal,credentials:'same-origin',redirect:'error'});
  if(response.status===204||response.status===404){await response.body?.cancel();if(kind==='vector')return {data:new ArrayBuffer(0)};throw new MapTileError(404);}
  if(!response.ok){await response.body?.cancel();throw new MapTileError(response.status);}
  const maximum=kind==='display-terrain'?2*1024**2:8*1024**2,declared=Number(response.headers.get('content-length'));
  if(declared>maximum){await response.body?.cancel();throw new MapTileError(502,'Oversized map tile');}
  const reader=response.body?.getReader();if(!reader)throw new MapTileError(502,'Empty map tile response');
  const chunks:Uint8Array[]=[];let length=0;
  try{while(true){const next=await reader.read();if(next.done)break;length+=next.value.byteLength;
    if(length>maximum)throw new MapTileError(502,'Oversized map tile');chunks.push(next.value);}
  }catch(error){await reader.cancel().catch(()=>undefined);throw error;}finally{reader.releaseLock();}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  signal.throwIfAborted();
  if(kind!=='display-terrain')return {data:bytes.buffer};
  const image=await displayTerrainImage(bytes,signal);
  if(signal.aborted){image.close();signal.throwIfAborted();}
  return {data:image};
};
