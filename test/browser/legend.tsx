import '@topomare/ui/styles.css';
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {MapLegend} from '../../src/MapLegend.js';
import {useLegendViewport} from '../../src/map/legend-viewport.js';
import {legendMetadata} from '../../src/map/legend-layer.js';
import {mapRoadColor,mapWayWidth} from '../../src/map/map-way-paint.js';

const map=new maplibregl.Map({container:'map',center:[0,0],zoom:14,style:{version:8,
  sources:{roads:{type:'geojson',data:{type:'FeatureCollection',features:['track','motorway'].map((highway,x)=>({
    type:'Feature',properties:{highway},geometry:{type:'LineString',coordinates:[[x,-.01],[x,.01]]}
  }))}}},
  layers:[{id:'roads',source:'roads',type:'line',metadata:legendMetadata('road'),
    paint:{'line-color':mapRoadColor(['get','highway']),'line-width':mapWayWidth(['get','highway'])}}]}});
Object.assign(window,{map});
function App(){
  const [open,setOpen]=useState(true),[roads,setRoads]=useState(true);
  const viewport=useLegendViewport(map,open);
  return <MapLegend open={open} onOpenChange={setOpen} content={{viewport,roads,roadsToggle:{checked:roads,onChange:show=>{
    map.setLayoutProperty('roads','visibility',show?'visible':'none');setRoads(show);
  }},approaches:false,osmTrails:false,rockdevTrails:false,viaFerratas:false,officialRoutes:false,outdoor:true,pois:false}}/>;
}
map.once('load',()=>createRoot(document.getElementById('legend')!).render(<App/>));
