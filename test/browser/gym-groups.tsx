import './ui.css';
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {placeSelection} from '../../src/map/selection-camera.js';
import {MapView} from '../../src/MapView.js';
import {ExplorerProvider} from '../../src/ExplorerProvider.js';
import {hierarchyFeatures} from '../../src/map/hierarchy-features.js';
import {mapMarkerImageId} from '../../src/map/presentation-registry.js';
import {hitAreaPaths,useAreaPaths} from '../../packages/rock-explorer/src/selected-path';
import type {Item} from '../../packages/rock-explorer/src/records';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../../src/styles.css';
import type {Map as LibreMap} from 'maplibre-gl';
declare global{interface Window{gymMap:LibreMap}}
const gyms=['a','b'].map((id,i)=>({placeId:id,parentPlaceId:null,name:'Gym '+id,disciplineMix:{BOULDERING:i,SPORT:1-i,TRAD:0,UNKNOWN:0},kind:'CLIMBING_FACILITY' as const,lifecycle:'DEVELOPMENT_ADVANCED' as const,location:{coordinates:[-9-i*.00003,38] as [number,number]}}));
const featuresAt=(zoom:number)=>hierarchyFeatures(gyms,undefined,zoom,()=>({priority:300,color:'#087f8c',iconId:mapMarkerImageId('GYM_BOULDERING','DEVELOPMENT_ADVANCED')}));
const style={version:8 as const,sources:{},layers:[{id:'background',type:'background' as const,paint:{'background-color':'#eef4ef'}}]};
// One independent walk crosses the group and both of its expanded pins.
const paths:Item[]=[{id:'walk',kind:'PATH_SEGMENT',name:'Walk',description:'',source:'fixture',parentId:null,
  geometry:{type:'LineString',coordinates:[[-9.01,38],[-8.99,38]]},extent:null,media:[],details:{arrivalEvidence:true}}];
function Fixture(){
 const [selected,setSelected]=useState('');
 const place=gyms.find(gym=>gym.placeId===selected);
 const [map,setMap]=useState<LibreMap>();
 useAreaPaths(map,paths);
 return <ExplorerProvider locale="en-GB" t={key=>key}>
 <div style={{height:650,position:'relative'}}><MapView style={style} hierarchyPlaces={gyms} features={featuresAt(11)} featuresAt={featuresAt}
  onStyleReady={setMap} onMapPoint={(_,detail)=>{
    const hit=map&&hitAreaPaths(map,detail.point,paths)[0];
    if(!hit)return false;
    setSelected(hit.id);
    return true;
  }}
  selectedId={selected} selectionNode={place?placeSelection(place):undefined} selectedGeometry={place?{type:'Point',coordinates:place.location.coordinates}:undefined}
  initialCamera={{center:[-9.000015,38],zoom:17,bearing:0,pitch:0}} onSelect={setSelected} attach={map=>{window.gymMap=map;}}
  onMapHits={hits=>setSelected(hits.hits.map(hit=>hit.id).join(','))}/></div><output aria-label="Selected gym">{selected}</output>
 </ExplorerProvider>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
