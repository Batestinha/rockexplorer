import './ui.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ClimbDeliveryDetails,ExplorerProvider,ListView,MapView,TopoViewer,RockTypeTree,ExplorerPanelHost,WorkspacePanel,type ExplorerNode,type ExplorerListMode,type ExplorerSort} from '../../src/index.js';
import {mapMarkerImageId} from '../../src/map/presentation-registry.js';
import '../../src/styles.css';
import type {Map as LibreMap} from 'maplibre-gl';
import {useContainerAccess} from '../../src/map/use-container-access.js';
import {placeSelection} from '../../src/map/selection-camera.js';
import {SearchResults,GeographicResults} from '../../src/index.js';
declare global{interface Window{accessMaps:Record<string,LibreMap>}}
window.accessMaps={};
const access={parkings:[],lines:[{id:'parking-link',name:'',coordinates:[[-8.01,39.6],[-8,39.6],[-7.99,39.6]] as [number,number][],connectorRanges:[[0,1]] as [number,number][]}]};
const id='11111111-1111-4111-8111-111111111111';
const path=[{id:'region',kind:'REGION',name:'Region'},{id,kind:'BOULDER',name:'Shared boulder'}];
const nodes:ExplorerNode[]=[{id,parentId:'region',name:'Shared boulder',kind:'BOULDER',path,updatedAt:'2026-10-20T00:00:00Z',grade:'6A',mapTargetId:id,mediaTargetId:id,hasChildren:false,matched:true}];
const features:GeoJSON.FeatureCollection={type:'FeatureCollection',features:[{type:'Feature',geometry:{type:'Point',coordinates:[-8,39.6]},properties:{id,name:'Shared boulder',nodeKind:'PLACE',kind:'BOULDER',priority:1,iconId:mapMarkerImageId('BOULDER','DEVELOPMENT_STARTED'),selected:false}}]};
const style={version:8 as const,sources:{},layers:[{id:'background',type:'background' as const,paint:{'background-color':'#e8ede9'}}]};
const container={placeId:'container-sector',name:'Sector',kind:'SECTOR' as const,parentPlaceId:null,
 labelPoint:{coordinates:[-8,39.6] as [number,number]},footprint:{type:'Polygon' as const,coordinates:[[[-8.002,39.599],[-7.998,39.599],[-7.998,39.601],[-8.002,39.599]]]}};
const gym={...container,placeId:'gym',name:'Gym',kind:'CLIMBING_FACILITY' as const,
 footprint:{type:'Polygon' as const,coordinates:[[[-8.000001,39.599999],[-7.999999,39.599999],[-7.999999,39.600001],[-8.000001,39.599999]]]}},
 boulder={...gym,placeId:id,name:'Boulder',kind:'BOULDER' as const};
const topo='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="180"><rect width="300" height="180" fill="#867764"/><path d="M70 155 Q130 70 65 20" fill="none" stroke="#ff00e3" stroke-width="5"/><circle cx="65" cy="20" r="14" fill="white"/><text x="65" y="25" text-anchor="middle">7</text></svg>');
function Fixture({app}:{app:string}){
 const [mode,setMode]=useState<ExplorerListMode>('tree'),[sort,setSort]=useState<ExplorerSort>('path'),[selected,setSelected]=useState<string|null>(null);
 const [visibleAccess,setVisibleAccess]=useState(access);
 const selectedPlace=[container,gym,boulder].find(place=>place.placeId===selected);
 return <section aria-label={app} style={{minWidth:0}}><h1>{app}</h1><ListView nodes={nodes} mode={mode} sort={sort} selectedId={selected} onMode={setMode} onSort={setSort} onOpen={n=>setSelected(n.id)} onShowMap={setSelected} onShowMedia={setSelected}/>
 <button data-refresh-access onClick={()=>setVisibleAccess({...access,lines:access.lines.map(line=>({...line}))})}>Refresh approach data</button>
 <button onClick={()=>setSelected(container.placeId)}>Open container</button><button disabled={!selected} onClick={()=>setSelected(null)}>Close container</button>
 <button onClick={()=>setSelected(gym.placeId)}>Open gym</button><button onClick={()=>setSelected(boulder.placeId)}>Open boulder</button>
 <div style={{height:280,marginTop:16}}><MapView style={style} features={features} access={visibleAccess} initialCamera={{center:[-8,39.6],zoom:13,bearing:0,pitch:0}} attach={map=>{window.accessMaps[app]=map;}} selectedId={selected}
  selectedGeometry={selectedPlace?.footprint??features.features[0]!.geometry} selectionNode={selectedPlace?placeSelection(selectedPlace):undefined} onSelect={setSelected}/></div>
 <TopoViewer url={topo} alt="Numbered topo" presentation={{schemaVersion:1,photoId:id,documentId:id,revisionId:id,sha256:'a'.repeat(64),routes:[{problemId:id,number:7,color:'#ff00e3',labelDrawn:true,name:'Historical route',grade:'6A'}]}}/>
 <div className="rockdev-map-legend"><RockTypeTree selection={[]} onChange={()=>{}}/></div>
 <ClimbDeliveryDetails name="Imported Atlantic traverse" details={{schemaVersion:1,sectorId:null,areaId:null,regionId:null,rockId:null,routeId:null,
  omissions:['location','sector','area','region'].map(element=>({element,reason:'Synthetic source does not supply this information',sourceDocumentId:id,sourceSha256:'a'.repeat(64),assessmentId:id,evidenceSha256:'b'.repeat(64)})),
  drawings:[{photoId:id,photoSha256:'a'.repeat(64),points:[{x:.1,y:.9},{x:.7,y:.1}]}]}}
  media={[{id,kind:'PHOTO',provider:'CATALOG',sha256:'a'.repeat(64)}]} imageUrl={()=>topo} locationKnown={false}/>
 <div data-action>{app==='Rockdev'?<button>Edit place</button>:<button>Download place</button>}</div></section>;
}
function PanelFixture(){
 const [open,setOpen]=useState(false),[returns,setReturns]=useState(0),[wide,setWide]=useState(false);
 return <div className="rockexplorer-workspace" style={{position:'relative',height:500}}>
  <button onClick={()=>setOpen(true)}>Show long panel heading</button><output>{returns} returns</output>
  <button onClick={()=>setWide(v=>!v)}>Change panel width</button>
  <div data-fixture-map-tools style={{position:"absolute",right:"var(--explorer-right,16px)",top:70,width:100,height:40}}>Map controls</div>
  <ExplorerPanelHost open={open} className={wide?"fixture-wide-panel":""} onClose={()=>setOpen(false)}/>
  <style>{`.fixture-wide-panel{width:58%!important}`}</style>
  <WorkspacePanel open={open} title="A sector with a long descriptive name" backLabel="Voltar a Praia da Califórnia e Cabo de Ares" onBack={()=>setReturns(n=>n+1)} onClose={()=>setOpen(false)}><p>Shared panel content</p></WorkspacePanel>
 </div>;
}
const accessProbe={active:0,peak:0,requests:0,aborted:0};
function AccessLoadingFixture(){
 const [ids,setIds]=useState<string[]>([]),[revision,setRevision]=useState(0);
 const data=useContainerAccess(ids,async(id,signal)=>{
  accessProbe.requests++;accessProbe.active++;accessProbe.peak=Math.max(accessProbe.peak,accessProbe.active);
  try{return await new Promise<string>((resolve,reject)=>{const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve(id);},200);
   const abort=()=>{clearTimeout(timer);accessProbe.aborted++;reject(new Error('Aborted'));};signal.addEventListener('abort',abort,{once:true});});}
  finally{accessProbe.active--;}
 },revision);
 Object.assign(window,{accessProbe});
 return <section aria-label="Access requests"><button onClick={()=>setIds(['a','b','c'])}>Open sectors</button><button onClick={()=>setIds([])}>Close sectors</button>
  <button onClick={()=>setRevision(n=>n+1)}>Refresh access</button><output>{data.values.join(',')}</output></section>;
}
function SearchFixture(){
 const [selected,setSelected]=useState('');
 return <section aria-label="Search visibility" style={{maxWidth:350}}><SearchResults
  records={<ListView nodes={[]} mode="flat" sort="path" onMode={()=>{}} onSort={()=>{}} onOpen={()=>{}}/>}
  geography={<GeographicResults loading={false} query="Town" onRetry={()=>{}} onSelect={entry=>setSelected(entry.name)}
    group={{state:'READY',entries:[{featureId:'town',name:'Town POI',category:'city',locality:null,localityRelation:'UNKNOWN',location:{type:'Point',coordinates:[-8,39]},bounds:null}],nextCursor:null,message:null,snapshot:null}}/>}/>
  <output>{selected}</output></section>;
}
createRoot(document.getElementById('root')!).render(<ExplorerProvider t={x=>x}><main style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:20}}><Fixture app="Rockdev"/><Fixture app="Rockdb"/></main><PanelFixture/><AccessLoadingFixture/><SearchFixture/></ExplorerProvider>);
