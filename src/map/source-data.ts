import type {GeoJSONSource} from 'maplibre-gl';
const rendered=new WeakMap<GeoJSONSource,{data:GeoJSON.FeatureCollection;identity:string;revision:string|number|undefined}>();
/** Unchanged display records must not rebuild worker tiles on status updates. Every layer that redraws on a style or
 * camera event goes through here: a source handed the same content again still reloads all of its tiles in the map's
 * one worker, and a handful of such layers keep that worker busy for seconds, so the markers of a group somebody just
 * opened wait behind them (user, 2027-01-01: "the parent remains visible, the drill down is absent").
 * Returns whether the content was handed to the map. */
export function setMapSourceData(source:GeoJSONSource|undefined,data:GeoJSON.FeatureCollection,revision?:string|number):boolean{
  if(!source)return false;
  const previous=rendered.get(source);
  if(previous&&(previous.data===data||revision!==undefined&&previous.revision===revision))return false;
  const identity=JSON.stringify(data),changed=previous?.identity!==identity;
  if(changed)source.setData(data);
  rendered.set(source,{data,identity,revision});
  return changed;
}

/** The committed anchors, including places whose worker tiles are still pending. */
export function mapSourceFeatures(source:GeoJSONSource|undefined) {
  return source ? rendered.get(source)?.data.features ?? [] : []
}
