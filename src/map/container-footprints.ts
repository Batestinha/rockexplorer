import {legendMetadata} from './legend-layer.js';
import {obsoletePresentation} from './obsolete-presentation.js';
import type {Map as LibreMap,GeoJSONSource} from 'maplibre-gl';
import {mapHierarchyExpansion,openMapContainerIds,type HierarchyPlace,type MapHierarchyExpansion,type MapNodeViewportBoundsV1} from './hierarchy.js';
import {geometryBounds} from './primitives.js';
import {setMapSourceData} from './source-data.js';
import {sketchPresentation} from './place-artwork.js';

export type ContainerBoundaryColors={REGION:string;AREA:string;SECTOR:string};
export const DEFAULT_CONTAINER_BOUNDARY_COLORS:ContainerBoundaryColors=Object.freeze({REGION:'#A855F7',AREA:'#22D3EE',SECTOR:'#F4511E'});
export const CONTAINER_BOUNDARY_CASING='#172B36';
export type FootprintPlace=HierarchyPlace&{footprint?:GeoJSON.Polygon|GeoJSON.MultiPolygon|null|undefined};
export type MapContainerFootprint<T extends FootprintPlace=FootprintPlace>={place:T;active:boolean;interactive:boolean;faded?:boolean};

/** Selection opens one branch. Search-area boundaries belong only to that
 * selected area; their markers remain available for discovery. */
export function hierarchyContext<T extends FootprintPlace>(places:readonly T[],selectedId:string|undefined,
  eligibleIds:ReadonlySet<string>,zoom=0,viewport?:MapNodeViewportBoundsV1):{expansion:MapHierarchyExpansion|undefined;footprints:MapContainerFootprint<T>[];accessSectorIds:string[];parkingPlaceIds:string[]} {
  const expansion=mapHierarchyExpansion(places,selectedId),opened=openMapContainerIds(places,zoom,expansion,viewport),active=expansion?.openContainerIds.at(-1);
  const openedParents=new Set(places.filter(place=>opened.has(place.placeId)).map(place=>place.parentPlaceId));
  // Explicitly opening a sector highlights it by fading every other boundary; sectors opened by zooming stay equal.
  const activeSector=places.find(place=>place.placeId===active&&place.kind==='SECTOR');
  const faded=(place:T)=>Boolean(activeSector&&place.placeId!==activeSector.placeId&&place.kind!=='SEARCH_AREA');
  const inView=(place:T)=>{
    if(!viewport)return true;
    const bounds=geometryBounds(place.footprint??{type:'Point',coordinates:place.labelPoint?.coordinates??place.location?.coordinates});
    return !!bounds&&bounds[0]<=viewport.east&&bounds[2]>=viewport.west&&bounds[1]<=viewport.north&&bounds[3]>=viewport.south;
  };
  return {expansion,footprints:places.filter(place=>place.kind!=='BOULDER'&&place.kind!=='PLACE'&&
    (place.kind==='SEARCH_AREA'?place.placeId===selectedId||Boolean(place.sketch)&&inView(place):
      expansion?(place.parentPlaceId===null||opened.has(place.parentPlaceId)||opened.has(place.placeId)):opened.has(place.placeId)&&eligibleIds.has(place.placeId)&&inView(place)))
    .map(place=>({place,active:expansion?place.placeId===active:!openedParents.has(place.placeId),interactive:eligibleIds.has(place.placeId)&&!opened.has(place.placeId),...(faded(place)?{faded:true}:{})})),
    parkingPlaceIds:places.filter(place=>['REGION','AREA','SECTOR'].includes(place.kind)&&opened.has(place.placeId)&&(expansion||eligibleIds.has(place.placeId)&&inView(place))).map(place=>place.placeId).sort(),
    accessSectorIds:places.filter(place=>place.kind==='SECTOR'&&opened.has(place.placeId)&&(expansion||eligibleIds.has(place.placeId)&&inView(place))).map(place=>place.placeId).sort()};
}
export function containerFootprintStyle(kind:string,active:boolean,colors:ContainerBoundaryColors=DEFAULT_CONTAINER_BOUNDARY_COLORS,faded=false){
  const level=kind==='REGION'?0:kind==='AREA'?1:kind==='SECTOR'?2:0;
  return {color:colors[kind as keyof ContainerBoundaryColors]??'#FACC15',opacity:active?.12:faded?.01:.035,lineOpacity:faded?.3:1,
    width:active?3:faded?1:1.5,casing:CONTAINER_BOUNDARY_CASING,casingWidth:1,order:level*10+(active?2:faded?-1:0)};
}
export function orderedContainerFootprints<T extends {place:{kind:string};active:boolean}>(items:readonly T[]):T[]{
  return [...items].sort((a,b)=>containerFootprintStyle(a.place.kind,a.active).order-containerFootprintStyle(b.place.kind,b.active).order);
}
export function mapHitHighlightColor(hit:{kind:string;objectType:string}|undefined,colors:ContainerBoundaryColors=DEFAULT_CONTAINER_BOUNDARY_COLORS){
  return hit?.kind==='PLACE'?containerFootprintStyle(hit.objectType,true,colors).color:'#FACC15';
}
export function containerFootprintGeoJson(footprints:readonly MapContainerFootprint[],colors?:ContainerBoundaryColors):GeoJSON.FeatureCollection {
  return {type:'FeatureCollection',features:orderedContainerFootprints(footprints).flatMap(({place,active,interactive,faded})=>place.footprint?[{
    type:'Feature',id:place.placeId,geometry:place.footprint,
    properties:{id:place.placeId,placeId:place.placeId,name:place.name,kind:place.kind,active,interactive,sketch:Boolean(place.sketch),...containerFootprintStyle(place.kind,active,colors,faded),
      // A guide's whereabouts ring is grey and dashed, the size of the doubt: it is not a boundary anyone drew.
      ...(place.kind==='SEARCH_AREA'&&place.sketch?{color:sketchPresentation.ring,opacity:.04,lineOpacity:.9,width:1.5}:{}),
      // Awaiting an update from its producer: a grey, solid outline (sketches keep their dashes).
      ...(place.obsolete?{color:obsoletePresentation.color,obsolete:true,lineOpacity:Math.min(obsoletePresentation.outlineOpacity,faded?.3:1)}:{})},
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
    layout:{'line-sort-key':['get','order']},paint:{'line-color':CONTAINER_BOUNDARY_CASING,'line-width':['+',['get','width'],2],'line-opacity':['get','lineOpacity']}},before);
  map.addLayer({id:CONTAINER_SOURCE+'-line',type:'line',source:CONTAINER_SOURCE,metadata:legendMetadata('footprint'),filter:['!=',['get','sketch'],true],
    layout:{'line-sort-key':['get','order']},paint:{'line-color':['get','color'],'line-width':['get','width'],'line-opacity':['get','lineOpacity']}},before);
  // A place whose boulders are only placed by a guide's sketch is outlined with a dashed line: the drawing is right, the ground is not surveyed.
  map.addLayer({id:CONTAINER_SOURCE+'-sketch',type:'line',source:CONTAINER_SOURCE,metadata:legendMetadata('footprint'),filter:['==',['get','sketch'],true],
    layout:{'line-sort-key':['get','order']},paint:{'line-color':['get','color'],'line-width':['get','width'],'line-opacity':['get','lineOpacity'],'line-dasharray':[...sketchPresentation.dash]}},before);
}
