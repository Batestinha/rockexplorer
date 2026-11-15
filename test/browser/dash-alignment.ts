import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {outdoorMapLayers} from '../../src/map/outdoor-map-style.js';
import {DEFAULT_MAP_ANNOTATIONS} from '../../src/map/map-annotations.js';
import {attachAccessPresentation,ACCESS_PATH_LAYER} from '../../src/map/access-presentation.js';
import {updateThematicLayers} from '../../src/map/map-thematic-layers.js';
const map=new maplibregl.Map({container:'map',style:{version:8,sources:{},layers:[{id:'bg',type:'background',paint:{'background-color':'#243d32'}}]},center:[0,0],zoom:14,canvasContextAttributes:{preserveDrawingBuffer:true},attributionControl:false});
const errors:string[]=[];map.on('error',e=>errors.push(e.error.message));
const rows=['clear','faint','unknown','official','authored','connector','preferred-connector'];
const latitude=(i:number)=>.006-i*.002;
const coordinates=(i:number):[number,number][]=>[[-.03,latitude(i)+.0006],[-.01,latitude(i)],[.01,latitude(i)],[.03,latitude(i)-.0006]];
const access=attachAccessPresentation(map);
map.on('load',()=>{
 map.addSource('ways',{type:'geojson',data:{type:'FeatureCollection',features:['good','bad','unknown'].map((trail_visibility,i)=>({type:'Feature',properties:{highway:'path',sac_scale:'demanding_mountain_hiking',surface:'asphalt',trail_visibility},geometry:{type:'LineString',coordinates:coordinates(i)}}))}});
 for(const original of outdoorMapLayers({sources:[{sourceId:'fixture',outdoorContract:'ROCKDEV_OUTDOOR_V1'}]} as never,DEFAULT_MAP_ANNOTATIONS,true,true)){
  if(original.type!=='line'||!/:trails(?:-clear|-faint)?(?:-halo|-surface)?$/.test(original.id))continue;
  const layer={...original,source:'ways'};delete layer['source-layer'];map.addLayer(layer);
 }
 updateThematicLayers(map,[{key:'official',name:'',geometry:{type:'LineString',coordinates:coordinates(3)},color:'#08734b',opacity:1,highlight:false,authorityRoute:{}},
  {key:'authored',name:'',geometry:{type:'LineString',coordinates:coordinates(4)},color:'#d44138',opacity:1,highlight:false,authoredTrail:{}}]);
 access.update({parkings:[],lines:[{id:'connector',name:'',coordinates:coordinates(5),connectorRanges:[[0,3]]},
  {id:'preferred-connector',name:'',coordinates:coordinates(6),preferred:true,connectorRanges:[[0,3]]}]});
 map.addSource('dem',{type:'raster-dem',tiles:[location.origin+'/dem/{z}/{x}/{y}.png'],tileSize:256,encoding:'terrarium',maxzoom:12});
 Object.assign(window,{dashTest:{map,errors,ready:true,rows,latitude,hitLayer:ACCESS_PATH_LAYER,
  terrain(){map.setTerrain({source:'dem'});map.jumpTo({pitch:50,bearing:0,zoom:14});},
  hover(index:number){const point=map.project([0,latitude(index)]);map.fire('mousemove',{point,lngLat:map.unproject(point)});},
 }});
});
