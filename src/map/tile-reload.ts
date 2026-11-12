import type {Map as LibreMap} from 'maplibre-gl';

export type TileCoordinate={x:number;y:number;z:number};
type TileLike={state:string;tileID?:{canonical?:TileCoordinate}};
/** The parts of MapLibre's per-source tile manager a retry needs: MapLibre 5 keeps the
 * visible pyramid in `_inViewTiles`; earlier versions kept a `_tiles` record. */
type TileManager={
  _inViewTiles?:{getAllIds():string[];getTileById(id:string):TileLike|undefined};
  _tiles?:Record<string,TileLike>;
  _reloadTile?:(id:string,state:string)=>unknown;
};

/** Reload only a source's failed tiles, and keep each out of the draw list until its pixels arrive.
 *
 * Reloading a whole source (setTiles/setUrl) leaves the healthy tiles alone but turns every errored
 * tile into a "reloading" one, which MapLibre counts as drawable. A raster tile with no image then
 * fails in drawRaster ("Cannot read properties of undefined (reading 'bind')") and the rest of that
 * frame is never drawn: on 2026-11-12, while the orthophoto provider was slow, both applications
 * flashed between the full map and the bare basemap, without imagery, labels or markers. A tile
 * marked "loading" first stays loading (MapLibre never turns a loading tile into a reloading one),
 * so it is drawn only once it has loaded. Returns how many tiles were reloaded. */
export function reloadFailedTiles(map:LibreMap,sourceId:string,only?:readonly TileCoordinate[]):number{
  const style=(map as unknown as {style?:{tileManagers?:Record<string,TileManager>;sourceCaches?:Record<string,TileManager>}}).style;
  const manager=style?.tileManagers?.[sourceId]??style?.sourceCaches?.[sourceId];
  const reloadTile=manager?._reloadTile;
  if(!manager||typeof reloadTile!=='function')return 0;
  const view=manager._inViewTiles;
  const entries:[string,TileLike|undefined][]=view?view.getAllIds().map(id=>[id,view.getTileById(id)]):Object.entries(manager._tiles??{});
  let reloaded=0;
  for(const [id,tile] of entries){
    if(tile?.state!=='errored')continue;
    const tileId=tile.tileID?.canonical;
    if(only&&!(tileId&&only.some(t=>t.x===tileId.x&&t.y===tileId.y&&t.z===tileId.z)))continue;
    tile.state='loading';
    try{void Promise.resolve(reloadTile.call(manager,id,'loading')).catch(()=>undefined);}
    catch{tile.state='errored';continue;}
    reloaded++;
  }
  if(reloaded)map.triggerRepaint?.();
  return reloaded;
}
