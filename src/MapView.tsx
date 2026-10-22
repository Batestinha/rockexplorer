import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Alert,Button} from 'antd';
import {LocateFixed,Maximize} from 'lucide-react';
import maplibregl,{type Map as LibreMap,type StyleSpecification,type GeoJSONSource} from 'maplibre-gl';
import {MapCanvas} from './MapCanvas.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {useMapRenderer} from './map/use-map-renderer.js';
import {installOutdoorImages} from './map/outdoor-map-style.js';
import {installPoiIcons} from './map/map-annotations.js';
import {installPlaceLayers} from './map/place-layers.js';
import {geometryBounds} from './map/primitives.js';
import type {ExplorerCamera} from './model.js';

export type MapViewProps={
  style:StyleSpecification;features:GeoJSON.FeatureCollection;active?:boolean|undefined;
  selectedId?:string|null|undefined;selectedGeometry?:unknown;initialCamera?:ExplorerCamera|undefined;
  onSelect:(id:string)=>void;onCamera?:(camera:ExplorerCamera)=>void;
  onBounds?:(bounds:[number,number,number,number])=>void;
  tools?:ReactNode;offline?:boolean|undefined;
};
export function MapView(props:MapViewProps){
  const {t}=useExplorerLanguage();
  const container=useRef<HTMLDivElement>(null),map=useRef<LibreMap|null>(null),marker=useRef<maplibregl.Marker|null>(null);
  const latest=useRef(props),[error,setError]=useState(''),[revision,setRevision]=useState(0);
  useLayoutEffect(()=>{latest.current=props;});
  const update=()=>{
    const instance=map.current;if(!instance?.isStyleLoaded())return;
    const features:GeoJSON.FeatureCollection={...latest.current.features,features:latest.current.features.features.map(feature=>({...feature,
      properties:{...feature.properties,selected:feature.properties?.id===latest.current.selectedId}}))};
    installPlaceLayers(instance,features);
    (instance.getSource('rockdev-places') as GeoJSONSource).setData(features);
    if(!instance.getLayer('rockexplorer-context'))instance.addLayer({id:'rockexplorer-context',type:'circle',source:'rockdev-places',
      filter:['all',['==',['geometry-type'],'Point'],['==',['get','nodeKind'],'CONTEXT']],
      paint:{'circle-radius':['case',['get','selected'],10,6],'circle-color':'#3b7eb9','circle-stroke-color':'#fff','circle-stroke-width':2}});
    if(!instance.getLayer('rockexplorer-extents'))instance.addLayer({id:'rockexplorer-extents',type:'fill',source:'rockdev-places',
      filter:['==',['geometry-type'],'Polygon'],paint:{'fill-color':'#28896b','fill-opacity':.12,'fill-outline-color':'#28896b'}},'rockdev-place-halo');
    if(!instance.getLayer('rockexplorer-approaches'))instance.addLayer({id:'rockexplorer-approaches',type:'line',source:'rockdev-places',
      filter:['==',['geometry-type'],'LineString'],paint:{'line-color':'#d78332','line-width':4}},'rockdev-place-halo');
  };
  useMapRenderer({container,map,active:props.active,compositionLabels:{loading:t('Loading map…'),delayed:t('The map is taking longer than expected to load.'),retry:t('Retry')},prepare:()=>({options:{style:latest.current.style,
    center:latest.current.initialCamera?.center??[-8,39.6],zoom:latest.current.initialCamera?.zoom??6,
    bearing:latest.current.initialCamera?.bearing??0,pitch:0,maxPitch:0,attributionControl:{compact:true}},attach:instance=>{
      const report=()=>{const b=instance.getBounds(),c=instance.getCenter();
        latest.current.onBounds?.([Math.max(-180,b.getWest()),Math.max(-85,b.getSouth()),Math.min(180,b.getEast()),Math.min(85,b.getNorth())]);
        latest.current.onCamera?.({center:[c.lng,c.lat],zoom:instance.getZoom(),bearing:instance.getBearing(),pitch:0});};
      instance.on('style.load',()=>{installPoiIcons(instance);installOutdoorImages(instance);update();setRevision(n=>n+1);report();});
      const hitLayers=['rockdev-places','rockexplorer-context','rockexplorer-approaches','rockexplorer-extents'];
      instance.on('click',event=>{const layers=hitLayers.filter(id=>instance.getLayer(id));if(!layers.length)return;
        const hit=instance.queryRenderedFeatures(event.point,{layers})[0];if(hit?.properties?.id)latest.current.onSelect(String(hit.properties.id));});
      instance.on('mousemove',event=>{const layers=hitLayers.filter(id=>instance.getLayer(id));
        instance.getCanvas().style.cursor=layers.length&&instance.queryRenderedFeatures(event.point,{layers}).length?'pointer':'';});
      instance.on('moveend',report);
      instance.on('error',()=>setError(latest.current.offline?t('This layer is outside the saved coverage.'):t('Some map tiles are temporarily unavailable.')));
      return()=>{marker.current?.remove();marker.current=null;};
    }}),onError:error=>setError(error instanceof Error?error.message:String(error))});
  const lastStyle=useRef(props.style);
  useEffect(()=>{if(lastStyle.current!==props.style){lastStyle.current=props.style;map.current?.setStyle(props.style);}},[props.style]);
  useEffect(update,[props.features,props.selectedId,revision]);
  const focused=useRef<string|null|undefined>(undefined);
  useEffect(()=>{
    if(!props.selectedId){focused.current=null;return;}
    const instance=map.current,bounds=geometryBounds(props.selectedGeometry);
    if(!instance||!bounds||focused.current===props.selectedId)return;focused.current=props.selectedId;
    if(bounds[0]===bounds[2]&&bounds[1]===bounds[3])instance.flyTo({center:[bounds[0],bounds[1]],zoom:Math.max(instance.getZoom(),14),duration:500});
    else instance.fitBounds([[bounds[0],bounds[1]],[bounds[2],bounds[3]]],{padding:65,maxZoom:17,duration:500});
  },[props.selectedId,props.selectedGeometry,revision]);
  const locate=()=>{
    if(!navigator.geolocation){setError(t('Location is unavailable. Allow location access and try again.'));return;}
    const expected=map.current;
    navigator.geolocation.getCurrentPosition(position=>{const instance=map.current;if(!instance||instance!==expected)return;
      marker.current??=new maplibregl.Marker({color:'#2878cc'});marker.current.setLngLat([position.coords.longitude,position.coords.latitude]).addTo(instance);
      instance.flyTo({center:[position.coords.longitude,position.coords.latitude],zoom:16});
    },()=>setError(t('Location is unavailable. Allow location access and try again.')),{enableHighAccuracy:true,timeout:15000});
  };
  const fit=()=>{
    const bounds=props.features.features.map(feature=>geometryBounds(feature.geometry)).filter(b=>b!==null);if(!bounds.length)return;
    const b=bounds.reduce((a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]);
    map.current?.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:60,maxZoom:16});
  };
  return <div className="rockexplorer-map"><MapCanvas containerRef={container} aria-label={t('Climbing places map')}/>
    <div className="rockexplorer-map-tools">{props.tools}<Button icon={<LocateFixed size={18}/>} aria-label={t('My location')} onClick={locate}/>
      <Button icon={<Maximize size={18}/>} aria-label={t('Show all places')} onClick={fit}/></div>
    {error?<Alert className="rockexplorer-map-message" type="warning" message={error} closable onClose={()=>setError('')}/>:null}
  </div>;
}
