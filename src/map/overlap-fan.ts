import type {Map as LibreMap,GeoJSONSource} from 'maplibre-gl';
import type {MapNodeV1} from './hierarchy.js';
import {MAP_FONT} from './map-annotations.js';
import {setMapSourceData} from './source-data.js';
/** A count group whose members overlap at this zoom fans out around its marker so
 * each member can be chosen; leaders join the fanned markers to their true positions. */
export const OVERLAP_FAN_SOURCE='rockdev-overlap-fan';
export const OVERLAP_FAN_MARKER_LAYER='rockdev-overlap-markers';
const empty=():GeoJSON.FeatureCollection=>({type:'FeatureCollection',features:[]});
export function fannedNodeGeoJson(map:Pick<LibreMap,'project'|'unproject'|'getCanvas'>,node:MapNodeV1|undefined):GeoJSON.FeatureCollection{
  if(!node||node.kind!=='COUNT_GROUP')return empty();
  const visible=node.children.slice(0,32),projected=map.project(node.point);
  const canvas=map.getCanvas(),radius=Math.min(110,Math.max(48,visible.length*12));
  const center={x:Math.max(radius+16,Math.min(canvas.clientWidth-radius-16,projected.x)),y:Math.max(radius+16,Math.min(canvas.clientHeight-radius-16,projected.y))};
  return {type:'FeatureCollection',features:visible.flatMap((child,index)=>{
    const angle=-Math.PI/2+index*2*Math.PI/visible.length;
    const target=map.unproject([center.x+Math.cos(angle)*radius,center.y+Math.sin(angle)*radius]);
    const point:[number,number]=[target.lng,target.lat];
    return [
      {type:'Feature' as const,geometry:{type:'LineString' as const,coordinates:[child.point,point]},properties:{kind:'line'}},
      {type:'Feature' as const,geometry:{type:'Point' as const,coordinates:point},properties:{kind:'point',id:child.placeId,name:child.name,label:child.kind==='BOULDER'?'B':child.kind[0]}},
    ];
  })};
}
export function installOverlapFan(map:LibreMap){
  if(map.getSource(OVERLAP_FAN_SOURCE))return;
  map.addSource(OVERLAP_FAN_SOURCE,{type:'geojson',data:empty()});
  map.addLayer({id:'rockdev-overlap-leaders',type:'line',source:OVERLAP_FAN_SOURCE,filter:['==',['get','kind'],'line'],paint:{'line-color':'#102a43','line-width':2,'line-dasharray':[2,1]}});
  map.addLayer({id:OVERLAP_FAN_MARKER_LAYER,type:'circle',source:OVERLAP_FAN_SOURCE,filter:['==',['get','kind'],'point'],paint:{'circle-radius':18,'circle-color':'#facc15','circle-stroke-color':'#102a43','circle-stroke-width':2}});
  map.addLayer({id:'rockdev-overlap-labels',type:'symbol',source:OVERLAP_FAN_SOURCE,filter:['==',['get','kind'],'point'],
    layout:{'text-field':['get','label'],'text-font':[MAP_FONT],'text-size':14,'text-allow-overlap':true,'text-ignore-placement':true},paint:{'text-color':'#102a43'}});
}
export function updateOverlapFan(map:LibreMap,node:MapNodeV1|undefined){
  installOverlapFan(map);
  setMapSourceData(map.getSource(OVERLAP_FAN_SOURCE) as GeoJSONSource|undefined,fannedNodeGeoJson(map,node));
}
/** Which map control labels the shared map localizes. */
export function localizeMapControls(root:HTMLElement,t:(key:string)=>string){
  for(const [selector,key] of [['.maplibregl-ctrl-zoom-in','Zoom in'],['.maplibregl-ctrl-zoom-out','Zoom out'],['.maplibregl-ctrl-compass','Reset bearing to north'],['.maplibregl-canvas','Map']] as const){
    for(const element of root.querySelectorAll<HTMLElement>(selector)){const label=t(key);element.setAttribute('aria-label',label);element.setAttribute('title',label);}
  }
}
