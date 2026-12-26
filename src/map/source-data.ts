import type {GeoJSONSource} from 'maplibre-gl';
const rendered=new WeakMap<GeoJSONSource,{data:GeoJSON.FeatureCollection;identity:string;revision:string|number|undefined}>();
/** Unchanged display records must not rebuild worker tiles on status updates. */
export function setMapSourceData(source:GeoJSONSource|undefined,data:GeoJSON.FeatureCollection,revision?:string|number){
  if(!source)return;
  const previous=rendered.get(source);
  if(previous&&(previous.data===data||revision!==undefined&&previous.revision===revision))return;
  const identity=JSON.stringify(data);
  if(previous?.identity!==identity)source.setData(data);
  rendered.set(source,{data,identity,revision});
}

/** The committed anchors, including places whose worker tiles are still pending. */
export function mapSourceFeatures(source:GeoJSONSource|undefined) {
  return source ? rendered.get(source)?.data.features ?? [] : []
}
