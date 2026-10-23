import type {GeoJSONSource} from 'maplibre-gl';
const rendered=new WeakMap<GeoJSONSource,string>();
/** Unchanged display records must not rebuild worker tiles on status updates. */
export function setMapSourceData(source:GeoJSONSource|undefined,data:GeoJSON.FeatureCollection){
  if(!source)return;
  const identity=JSON.stringify(data);
  if(rendered.get(source)===identity)return;
  source.setData(data);rendered.set(source,identity);
}
