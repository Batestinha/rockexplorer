import type {Map as LibreMap} from 'maplibre-gl';
import type {MapSource} from './presentation-types.js';
import {mapSourceCoversViewport,mapSourceIntersectsViewport} from './coverage.js';
export const TOPO_TERRAIN_SOURCE='dgt-mainland-topographic-terrain';
export const TOPO_CONTOUR_SOURCE='dgt-mainland-topographic-contours';
export type ExplorerUnderlay={id:string;visible:boolean;opacity:number};
export type ExplorerRasterLayer={id:string;tiles:string;minimumZoom:number;maximumZoom:number;availability:string;delivery:string;vectorSourceLayer?:string|null|undefined;provider?:{attribution:string}|null|undefined;sources:readonly {attribution:string}[]};
export function twoDPresentation(sources:readonly MapSource[],basemap:'TOPOGRAPHIC'|'PLAIN',underlays:readonly ExplorerUnderlay[],trails:boolean,viaFerratas=trails){
  return {overlaySourceIds:sources.filter(source=>(trails||viaFerratas)&&(source.role==='TRAIL_OVERLAY'||'outdoorContract' in source)||basemap==='TOPOGRAPHIC'&&source.sourceId===TOPO_CONTOUR_SOURCE).map(s=>s.sourceId),
    hillshadeEnabled:basemap==='TOPOGRAPHIC'&&!underlays.some(layer=>layer.visible&&layer.opacity>=1)};
}
export type DisplayTerrain={sourceId:string;kind:string;coverage:GeoJSON.Polygon|GeoJSON.MultiPolygon;minimumZoom:number;resolutionClass?:string|undefined;nativeResolutionMetres?:number|undefined;terrainPurpose?:string|undefined};
export function selectDisplayTerrain<T extends DisplayTerrain>(sources:readonly T[],viewport:{west:number;south:number;east:number;north:number;zoom:number},purpose:'TERRAIN'|'HILLSHADE'='TERRAIN'):T|undefined {
  return sources.filter(s=>s.kind==='RASTER_DEM_PMTILES'&&s.resolutionClass!==undefined&&s.nativeResolutionMetres!==undefined&&s.terrainPurpose!=='ANALYSIS'&&s.resolutionClass!=='DETAIL'&&
    (purpose==='HILLSHADE'?mapSourceIntersectsViewport(s,viewport):mapSourceCoversViewport(s,viewport))&&viewport.zoom>=s.minimumZoom&&(purpose==='HILLSHADE'||s.resolutionClass!=='RENDER'||viewport.zoom>=15))
    .sort((a,b)=>Number(mapSourceCoversViewport(b,viewport))-Number(mapSourceCoversViewport(a,viewport))||a.nativeResolutionMetres!-b.nativeResolutionMetres!||a.sourceId.localeCompare(b.sourceId))[0];
}
export function applyDisplayHillshade(map:LibreMap,sources:readonly DisplayTerrain[],enabled:boolean){
  const b=map.getBounds(),selected=enabled?selectDisplayTerrain(sources.filter(s=>!!map.getSource(`rockdev-map-${s.sourceId}`)),{west:b.getWest(),east:b.getEast(),south:b.getSouth(),north:b.getNorth(),zoom:map.getZoom()},'HILLSHADE'):undefined;
  for(const source of sources){const id=`terrain-hillshade-${source.sourceId}`;if(map.getLayer(id))map.setLayoutProperty(id,'visibility',source===selected?'visible':'none');}
}
