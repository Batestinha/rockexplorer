import type {Map as LibreMap,GeoJSONSource} from 'maplibre-gl';
import {CONTAINER_BOUNDARY_CASING} from './container-footprints.js';
import {setMapSourceData} from './source-data.js';
/** Reference selection styling and source lifetime shared by every renderer. */
export function updateHitHighlight(map:LibreMap,geometry?:GeoJSON.Geometry,color='#facc15'){
  const id='rockdev-hit-highlight',data:GeoJSON.FeatureCollection={type:'FeatureCollection',features:geometry?[{type:'Feature',geometry,properties:{color}}]:[]};
  const source=map.getSource(id) as GeoJSONSource|undefined;
  if(source){setMapSourceData(source,data);return;}
  map.addSource(id,{type:'geojson',data});
  map.addLayer({id:id+'-point',type:'circle',source:id,filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':21,'circle-color':'#facc15','circle-opacity':.25,'circle-stroke-color':'#facc15','circle-stroke-width':3}});
  map.addLayer({id:id+'-casing',type:'line',source:id,filter:['!=',['geometry-type'],'Point'],paint:{'line-color':CONTAINER_BOUNDARY_CASING,'line-width':7}});
  map.addLayer({id:id+'-line',type:'line',source:id,filter:['!=',['geometry-type'],'Point'],paint:{'line-color':['get','color'],'line-width':5}});
}
