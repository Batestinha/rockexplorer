import type {Map,GeoJSONSource} from 'maplibre-gl';
import type {NavigationState} from './navigation-controller.js';
import type {NavigationRequest} from './navigation-types.js';
import {navigationCamera,navigationInsets} from './navigation-camera.js';
import {setMapSourceData} from './source-data.js';
const SOURCE='rockdev-navigation',PUCK_IMAGE='rockexplorer-navigation-puck';
/** A white disc with a blue arrow; rotated to the course on the map plane. */
export const NAVIGATION_PUCK_SVG='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56"><circle cx="28" cy="28" r="24" fill="#fff" stroke="#1677ff" stroke-width="3"/><path d="M28 12 L40 38 L28 32 L16 38 Z" fill="#1677ff"/></svg>');
const loading=new WeakSet<Map>();
/** Browsers decode an SVG through an image element, not through createImageBitmap, which MapLibre's loadImage uses. */
export function loadPuckImage(url=NAVIGATION_PUCK_SVG,create:()=>HTMLImageElement=()=>new Image()):Promise<HTMLImageElement>{
  return new Promise((resolve,reject)=>{const image=create();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('Navigation puck image failed'));image.src=url;});
}
function ensurePuck(map:Map){
  if(map.hasImage(PUCK_IMAGE)||loading.has(map))return;loading.add(map);
  loadPuckImage().then(image=>{if(map.getStyle()&&!map.hasImage(PUCK_IMAGE))map.addImage(PUCK_IMAGE,image,{pixelRatio:2});addPuckLayer(map);}).catch(()=>loading.delete(map));
}
function addPuckLayer(map:Map){
  if(!map.getSource(SOURCE)||map.getLayer(SOURCE+'-puck')||!map.hasImage(PUCK_IMAGE))return;
  map.addLayer({id:SOURCE+'-puck',type:'symbol',source:SOURCE,filter:['==',['get','kind'],'puck'],
    layout:{'icon-image':PUCK_IMAGE,'icon-rotate':['get','course'],'icon-rotation-alignment':'map','icon-pitch-alignment':'map','icon-allow-overlap':true,'icon-ignore-placement':true}});
}
/** Draws the route and, while guiding, the snapped position puck. */
export function applyNavigationMap(map:Map,state:NavigationState){
  const features:GeoJSON.Feature[]=[];
  if(state.route)features.push({type:'Feature',properties:{kind:'route'},geometry:{type:'LineString',coordinates:state.route.geometry.map(point=>[point.lng,point.lat])}});
  if(state.phase==='NAVIGATING'&&state.snappedPosition&&state.locationStatus==='TRACKING')
    features.push({type:'Feature',properties:{kind:'puck',course:state.course??0},geometry:{type:'Point',coordinates:state.snappedPosition}});
  const data:GeoJSON.FeatureCollection={type:'FeatureCollection',features};
  if(!map.getSource(SOURCE)){
    map.addSource(SOURCE,{type:'geojson',data});
    const before=['rockdev-selected-footprint-fill','rockdev-place-halo','rockdev-places'].find(layer=>map.getLayer(layer));
    map.addLayer({id:SOURCE+'-casing',type:'line',source:SOURCE,filter:['==',['get','kind'],'route'],paint:{'line-color':'#fffdf7','line-width':8}},before);
    map.addLayer({id:SOURCE+'-route',type:'line',source:SOURCE,filter:['==',['get','kind'],'route'],paint:{'line-color':'#be258a','line-width':5,'line-opacity':.85}},before);
  }else setMapSourceData(map.getSource(SOURCE) as GeoJSONSource,data);
  if(state.phase==='NAVIGATING'){ensurePuck(map);addPuckLayer(map);}
}
export type FollowOptions={mode?:NavigationRequest['mode']|undefined;compassHeading?:number|undefined;duration?:number|undefined};
/** Moves the camera for a fix while following; the app's map keeps control otherwise. */
export function followNavigationMap(map:Map,state:NavigationState,options:FollowOptions={}){
  const container=map.getContainer();
  const camera=navigationCamera(state,{width:container.clientWidth,height:container.clientHeight,...navigationInsets(container)},
    {mode:options.mode,compassHeading:options.compassHeading,previousBearing:map.getBearing(),currentZoom:map.getZoom()});
  if(!camera)return;
  map.easeTo({...camera,pitch:Math.min(camera.pitch,map.getMaxPitch()),duration:options.duration??900,essential:true});
}
/** The whole route, north-up and flat, for the Overview action and route previews. */
export function overviewNavigationMap(map:Map,state:NavigationState){
  const bounds=state.route?.bbox;if(!bounds)return;
  const container=map.getContainer(),insets=navigationInsets(container);
  map.fitBounds([[bounds.sw.lng,bounds.sw.lat],[bounds.ne.lng,bounds.ne.lat]],{padding:{top:insets.topInset+40,bottom:insets.bottomInset+40,left:40,right:40},maxZoom:17,bearing:0,pitch:0,duration:600});
}
