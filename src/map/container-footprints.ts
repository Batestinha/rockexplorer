import type {Map as LibreMap,GeoJSONSource} from 'maplibre-gl';
import {mapHierarchyExpansion,type HierarchyPlace,type MapHierarchyExpansion} from './hierarchy.js';
import {setMapSourceData} from './source-data.js';

export type ContainerBoundaryColors={REGION:string;AREA:string;SECTOR:string};
export const DEFAULT_CONTAINER_BOUNDARY_COLORS:ContainerBoundaryColors=Object.freeze({REGION:'#A855F7',AREA:'#22D3EE',SECTOR:'#F4511E'});
export const CONTAINER_BOUNDARY_CASING='#172B36';
export type FootprintPlace=HierarchyPlace&{footprint?:GeoJSON.Polygon|GeoJSON.MultiPolygon|null|undefined};
export type MapContainerFootprint<T extends FootprintPlace=FootprintPlace>={place:T;active:boolean;interactive:boolean};

/** Selection opens one branch. Search-area boundaries belong only to that
 * selected area; their markers remain available for discovery. */
export function hierarchyContext<T extends FootprintPlace>(places:readonly T[],selectedId:string|undefined,
  eligibleIds:ReadonlySet<string>):{expansion:MapHierarchyExpansion|undefined;footprints:MapContainerFootprint<T>[]} {
  const expansion=mapHierarchyExpansion(places,selectedId),opened=new Set(expansion?.openContainerIds),active=expansion?.openContainerIds.at(-1);
  return {expansion,footprints:places.filter(place=>place.kind!=='BOULDER'&&
    (place.kind==='SEARCH_AREA'?place.placeId===selectedId:
      !!expansion&&(place.parentPlaceId===null||opened.has(place.parentPlaceId)||opened.has(place.placeId))))
    .map(place=>({place,active:place.placeId===active,interactive:eligibleIds.has(place.placeId)&&!opened.has(place.placeId)}))};
}
export function containerFootprintStyle(kind:string,active:boolean,colors:ContainerBoundaryColors=DEFAULT_CONTAINER_BOUNDARY_COLORS){
  const level=kind==='REGION'?0:kind==='AREA'?1:kind==='SECTOR'?2:0;
  return {color:colors[kind as keyof ContainerBoundaryColors]??'#FACC15',opacity:active?.12:.035,
    width:active?3:1.5,casing:CONTAINER_BOUNDARY_CASING,casingWidth:1,order:level*10+(active?2:0)};
}
export function orderedContainerFootprints<T extends {place:{kind:string};active:boolean}>(items:readonly T[]):T[]{
  return [...items].sort((a,b)=>containerFootprintStyle(a.place.kind,a.active).order-containerFootprintStyle(b.place.kind,b.active).order);
}
export function mapHitHighlightColor(hit:{kind:string;objectType:string}|undefined,colors:ContainerBoundaryColors=DEFAULT_CONTAINER_BOUNDARY_COLORS){
  return hit?.kind==='PLACE'?containerFootprintStyle(hit.objectType,true,colors).color:'#FACC15';
}
export function containerFootprintGeoJson(footprints:readonly MapContainerFootprint[],colors?:ContainerBoundaryColors):GeoJSON.FeatureCollection {
  return {type:'FeatureCollection',features:orderedContainerFootprints(footprints).flatMap(({place,active,interactive})=>place.footprint?[{
    type:'Feature',id:place.placeId,geometry:place.footprint,
    properties:{id:place.placeId,placeId:place.placeId,name:place.name,kind:place.kind,active,interactive,...containerFootprintStyle(place.kind,active,colors)},
  }]:[])};
}
export const CONTAINER_SOURCE='rockdev-selected-footprint';
export function updateContainerFootprints(map:LibreMap,footprints:readonly MapContainerFootprint[],colors?:ContainerBoundaryColors){
  const data=containerFootprintGeoJson(footprints,colors),source=map.getSource(CONTAINER_SOURCE) as GeoJSONSource|undefined;
  if(source){setMapSourceData(source,data);return;}
  map.addSource(CONTAINER_SOURCE,{type:'geojson',data});
  const before=map.getLayer('rockdev-place-halo')?'rockdev-place-halo':undefined;
  map.addLayer({id:CONTAINER_SOURCE+'-fill',type:'fill',source:CONTAINER_SOURCE,
    layout:{'fill-sort-key':['get','order']},paint:{'fill-color':['get','color'],'fill-opacity':['get','opacity']}},before);
  map.addLayer({id:CONTAINER_SOURCE+'-casing',type:'line',source:CONTAINER_SOURCE,
    layout:{'line-sort-key':['get','order']},paint:{'line-color':CONTAINER_BOUNDARY_CASING,'line-width':['+',['get','width'],2]}},before);
  map.addLayer({id:CONTAINER_SOURCE+'-line',type:'line',source:CONTAINER_SOURCE,
    layout:{'line-sort-key':['get','order']},paint:{'line-color':['get','color'],'line-width':['get','width']}},before);
}
