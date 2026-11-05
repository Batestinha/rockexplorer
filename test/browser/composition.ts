import {retainDisplayTerrainDecoder} from '../../src/map/display-terrain-decoder.js';
import {explorerTileProtocol,presentationTileUrl} from '../../src/map/tile-presentation.js';
import {installMapHealth} from '../../src/map/map-health.js';
import maplibregl,{type StyleSpecification} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../../src/styles.css';
import {installMapComposition} from '../../src/map/map-composition.js';
import {installOutdoorImages} from '../../src/map/outdoor-map-style.js';

maplibregl.addProtocol('rockexplorer-tile',explorerTileProtocol);
const releaseDecoder=retainDisplayTerrainDecoder();
const style=(scene:string):StyleSpecification=>({version:8,sources:{
  base:{type:'raster',tiles:[scene==='missing'?presentationTileUrl(`${location.origin}/tiles/${scene}/base/{z}/{x}/{y}`,'raster'):`${location.origin}/tiles/${scene}/base/{z}/{x}/{y}`],tileSize:256,maxzoom:0},
  detail:{type:'vector',tiles:[`${location.origin}/tiles/${scene}/detail/{z}/{x}/{y}`],maxzoom:0},
  dem:{type:'raster-dem',tiles:[presentationTileUrl(`${location.origin}/tiles/${scene}/dem/{z}/{x}/{y}`,'display-terrain')],tileSize:256,encoding:'terrarium',maxzoom:0},
  contours:{type:'vector',tiles:[`${location.origin}/tiles/${scene}/contours/{z}/{x}/{y}`],maxzoom:0},
  ...(scene.startsWith('optional')?{imagery:{type:'raster' as const,tiles:[`${location.origin}/tiles/${scene}/imagery/{z}/{x}/{y}`],tileSize:256,maxzoom:0}}:{}),
},layers:[
  {id:'background',type:'background',paint:{'background-color':'#e8ede9'}},
  {id:scene.startsWith('independent')?'rockdev-base:fixture:raster':'base',type:'raster',source:'base',paint:{'raster-fade-duration':0}},
  {id:'landcover',type:'fill',source:'detail','source-layer':'landcover',paint:{'fill-color':'#a9cc91'}},
  {id:'hillshade',type:'hillshade',source:'dem',paint:{'hillshade-exaggeration':.85}},
  {id:'textures',type:'fill',source:'detail','source-layer':'landcover',paint:{'fill-pattern':'rockdev-texture-forest'}},
  {id:'contours',type:'line',source:'contours','source-layer':'contours',paint:{'line-color':'#8b694a','line-width':2}},
  ...(scene.startsWith('optional')?[{id:'imagery',type:'raster' as const,source:'imagery',metadata:{'rockexplorer:optional-underlay':true},paint:{'raster-fade-duration':0}}]:[]),
]});
const map=new maplibregl.Map({container:'map',style:style('first'),center:[0,0],zoom:2,fadeDuration:0,attributionControl:false});
map.on('style.load',()=>installOutdoorImages(map));
let clicks=0;
map.on('click',()=>clicks++);
const resourceErrors:{source?:string;status?:number;name?:string;message?:string}[]=[];
map.on('error',event=>{if(resourceErrors.length<50)resourceErrors.push({source:event.sourceId,status:event.error?.status,name:event.error?.name,message:event.error?.message});});
const releaseHealth=installMapHealth(map,key=>key);
const release=installMapComposition(map,{maximumWaitMs:5000});
Object.assign(window,{fixture:{map,resourceErrors,scene:(name:string)=>map.setStyle(style(name)),clicks:()=>clicks,
  frame:()=>document.querySelector<HTMLCanvasElement>('.rockexplorer-map-composition-frame')?.toDataURL(),
  dispose:()=>{releaseHealth();release();map.remove();releaseDecoder();}}});
