import {OSM_LABEL_SCHEMA} from './osm-label-policy.js';
import type {MapSource} from './presentation-types.js';
const known=new Map<string,{labels:boolean;geographic:boolean}>();
const key=(source:MapSource)=>`${source.archiveUrl??source.sourceId}:${source.sourceVersion}`;
export const hasOsmLabels=(source:MapSource)=>known.get(key(source))?.labels??source.labelSchema===OSM_LABEL_SCHEMA;
export const hasCanonicalGeographicLabels=(source:MapSource)=>known.get(key(source))?.geographic===true;
/** Metadata is read by the owning application's online/offline transport. */
export function rememberOsmLabelCapabilities(source:MapSource,raw:unknown):boolean{
  const metadata=raw as {name?:string;description?:string;vector_layers?:{id:string}[]};
  const labels=metadata.name===OSM_LABEL_SCHEMA||Array.isArray(metadata.vector_layers)&&metadata.vector_layers.some(layer=>layer.id==='label_points'||layer.id==='label_lines');
  let policy=0;try{policy=Number(JSON.parse(metadata.description??'{}').labelPolicyVersion??0);}catch{/* Legacy metadata has a human-readable description. */}
  known.set(key(source),{labels,geographic:labels&&policy>=2});
  if(known.size>128)known.delete(known.keys().next().value!);
  return labels;
}
