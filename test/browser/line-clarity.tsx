import './ui.css';
import { AppearanceProvider } from "@topomare/ui";
import React from 'react';
import {createRoot} from 'react-dom/client';

import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../../src/styles.css';
import {MapLegend,SectorAccessLegend} from '../../src/MapLegend.js';
import {ExplorerProvider} from '../../src/ExplorerProvider.js';
import {outdoorMapLayers} from '../../src/map/outdoor-map-style.js';
import {OUTDOOR_DIFFICULTIES} from '../../src/map/outdoor-presentation.js';
import {DEFAULT_MAP_ANNOTATIONS} from '../../src/map/map-annotations.js';
import {attachAccessPresentation} from '../../src/map/access-presentation.js';
import {updateThematicLayers} from '../../src/map/map-thematic-layers.js';
import {OUTDOOR_OFFICIAL_ROUTE} from '../../src/map/outdoor-presentation.js';
import type {MapCatalog} from '../../src/map/vocabulary.js';
const catalog={sources:[{sourceId:'fixture',outdoorContract:'ROCKDEV_OUTDOOR_V1'}]} as unknown as MapCatalog;
const examples=[
  ...OUTDOOR_DIFFICULTIES.map(d=>({source:'trails',highway:'path',sac_scale:d.tag,trail_visibility:'good'})),
  {source:'trails',highway:'path'},{source:'trails',highway:'path',trail_visibility:'bad'},
  {source:'trails',highway:'via_ferrata'},
  ...['motorway','primary','secondary','residential'].map(highway=>({source:'roads',highway,surface:'asphalt'})),
  ...[{surface:'gravel'},{},{access:'private'}].map(tags=>({source:'roads',highway:'residential',...tags})),
  {source:'water',waterway:'stream'},{source:'water',waterway:'stream',intermittent:'yes'},
];
const coordinates=(i:number):[number,number][]=>[[-9.004,39.005-i*.00045],[-9.001,39.0051-i*.00045],[-8.996,39.005-i*.00045]];
function Fixture(){
 const mount=React.useRef<HTMLDivElement>(null);
 React.useEffect(()=>{
  const map=new maplibregl.Map({container:mount.current!,style:{version:8,sources:{},layers:[{id:'bg',type:'background',paint:{'background-color':'#c7c9ac'}}]},center:[-9,39],zoom:15,attributionControl:false,canvasContextAttributes:{preserveDrawingBuffer:true}});
  const errors:string[]=[];map.on('error',e=>errors.push(e.error.message));
  const access=attachAccessPresentation(map);
  map.on('load',()=>{
   map.resize();
   for(const source of ['trails','roads','water'])map.addSource(source,{type:'geojson',data:{type:'FeatureCollection',features:examples.flatMap((p,i)=>p.source===source?[{type:'Feature',properties:p,geometry:{type:'LineString',coordinates:coordinates(i)}}]:[])}});
   for(const original of outdoorMapLayers(catalog,{...DEFAULT_MAP_ANNOTATIONS,roadsEnabled:true},true,true)){
    if(original.type!=='line'||!['trails','roads','water'].includes(String(original['source-layer'])))continue;
    const layer={...original,source:String(original['source-layer'])};delete layer['source-layer'];map.addLayer(layer);
   }
   updateThematicLayers(map,[{key:'official',name:'Official',geometry:{type:'LineString',coordinates:coordinates(18)},color:OUTDOOR_OFFICIAL_ROUTE.color,opacity:1,highlight:false,authorityRoute:{}},
     {key:'authored',name:'Rockdev',geometry:{type:'LineString',coordinates:coordinates(19)},color:'#d44138',opacity:1,highlight:false,authoredTrail:{}}]);
   access.update({parkings:[],lines:[{id:'normal',name:'',coordinates:coordinates(20)},{id:'preferred',name:'',coordinates:coordinates(21),preferred:true},{id:'connector',name:'',coordinates:coordinates(22),connectorRanges:[[0,2]]}]});
   map.addSource('dem',{type:'raster-dem',tiles:[location.origin+'/dem/{z}/{x}/{y}.png'],tileSize:256,encoding:'terrarium',maxzoom:12});
   Object.assign(window,{lineFixture:{map,errors,terrain:()=>{map.setTerrain({source:'dem'});map.easeTo({pitch:55,bearing:8,zoom:14.5,duration:0});},flat:()=>{map.setTerrain(null);map.easeTo({pitch:0,bearing:0,zoom:15,duration:0});}}});
  });
  return()=>{access.dispose();map.remove();};
 },[]);
 return <div style={{display:'grid',gridTemplateColumns:'420px 1fr',gap:12,color:'#ecf3ee'}}>
  <AppearanceProvider app="fixture" theme={"dark"}><ExplorerProvider locale="pt-PT" t={s=>s}><MapLegend open onOpenChange={()=>{}} content={{approaches:true,osmTrails:true,rockdevTrails:true,roads:true,viaFerratas:true,officialRoutes:true,outdoor:true,pois:false,rasters:[],groups:[{key:'access',title:'Sector access',body:<SectorAccessLegend parking={false}/>}]}}/></ExplorerProvider></AppearanceProvider>
  <div ref={mount} style={{height:900,width:'100%',minWidth:0,position:'sticky',top:0}}/>
 </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
