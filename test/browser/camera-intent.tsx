import './ui.css';
import React,{useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PlaceSections} from '../../src/PlacePresentation.js';
import {MapView} from '../../src/MapView.js';
import {ExplorerProvider} from '../../src/ExplorerProvider.js';
import {placeSelection} from '../../src/map/selection-camera.js';
import type {FootprintPlace} from '../../src/map/container-footprints.js';
import type {Map as LibreMap} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../../src/styles.css';
declare global{interface Window{intentMap:LibreMap}}
const empty={type:'FeatureCollection' as const,features:[]};
// The owner supplies the sector's parking box with its map record (2.4.0), so Approaches never waits for access data.
const cached:FootprintPlace={placeId:'cached',name:'Cached container',kind:'SECTOR',parentPlaceId:null,location:{coordinates:[-9,38]},
 parkingBounds:[[-9.02,37.985],[-8.97,38.02]],footprint:{type:'Polygon',coordinates:[[[-9.002,37.998],[-8.998,37.998],[-8.998,38.002],[-9.002,38.002],[-9.002,37.998]]]}};
const records=[cached];
function Fixture(){
 const [accessKey,setAccessKey]=useState(0);
 const [selected,setSelected]=useState(''),[loaded,setLoaded]=useState(false),[enriched,setEnriched]=useState(false),[dark,setDark]=useState(false);
 const style=useMemo(()=>({version:8 as const,sources:{},layers:[{id:'background',type:'background' as const,paint:{'background-color':dark?'#cad8cd':'#eef4ef'}}]}),[dark]);
 const selection=useMemo(()=>{
  if(!selected||(selected==='late'||selected==='cached')&&!loaded)return undefined;
  const x=selected==='newer'?-9.01:-9,h=enriched?.02:.002;
  const place:FootprintPlace={placeId:selected,name:selected,kind:'SECTOR',parentPlaceId:null,location:{coordinates:[x,38]},footprint:{type:'Polygon',coordinates:[[[x-h,38-h],[x+h,38-h],[x+h,38+h],[x-h,38+h],[x-h,38-h]]]}};
  return placeSelection(place);
 },[selected,loaded,enriched]);
 return <ExplorerProvider locale="en-GB" t={key=>key}>
  <div style={{height:520,position:'relative'}}><MapView style={style} features={empty} hierarchyPlaces={records} selectedId={selected} selectionNode={selection} accessRequest={accessKey?{key:accessKey,placeId:'cached',place:cached}:undefined} selectedGeometry={selection?{type:'Point',coordinates:selection.node.point}:undefined}
   initialCamera={{center:[-9,38],zoom:12,bearing:0,pitch:0}} cameraRequest={{center:[-9,38],zoom:12,bearing:0,revision:1}} onSelect={setSelected} attach={map=>{window.intentMap=map;}}/></div>
  <PlaceSections kind="SECTOR" items={[{key:'access',label:'Parking and Approach'},{key:'places',label:'Boulders'},{key:'details',label:'Details'}]}
   active={accessKey?'access':'details'} onChange={tab=>{if(tab==='access')setAccessKey(k=>k+1);}}/>
  <button onClick={()=>{setLoaded(false);setSelected('cached');}}>Select cached container</button><output aria-label="Detail state">{loaded?'ready':'pending'}</output>
  <button onClick={()=>setSelected('area')}>Open container</button><button onClick={()=>setEnriched(true)}>Enrich geometry</button>
  <button onClick={()=>{setSelected('late');setLoaded(false);}}>Select pending</button><button onClick={()=>setLoaded(true)}>Deliver detail</button>
  <button onClick={()=>setSelected('newer')}>Select newer</button><button onClick={()=>setSelected('')}>Dismiss</button><button onClick={()=>setDark(v=>!v)}>Change style</button>
 </ExplorerProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
