import type {FootprintPlace} from './map/container-footprints.js';
import type {MapNodeViewportBoundsV1} from './map/hierarchy.js';
import {updateHitHighlight} from './map/hit-highlight.js';
import {setMapSourceData} from './map/source-data.js';
import {attachAccessPresentation,ACCESS_SOURCE,ACCESS_PATH_LAYER,type ExplorerAccess} from './map/access-presentation.js';
import {updateContainerFootprints,CONTAINER_SOURCE,type MapContainerFootprint,type ContainerBoundaryColors} from './map/container-footprints.js';
import {exploreMapNode,mapHierarchyViewport} from './map/selection-camera.js';
import type {MapNodeV1} from './map/hierarchy.js';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Alert,Button} from 'antd';
import maplibregl,{type Map as LibreMap,type StyleSpecification,type GeoJSONSource} from 'maplibre-gl';
import {MapCanvas} from './MapCanvas.js';
import {LocationControl} from './LocationControl.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {useMapRenderer} from './map/use-map-renderer.js';
import {installOutdoorImages} from './map/outdoor-map-style.js';
import {installPoiIcons,MAP_FONT} from './map/map-annotations.js';
import {installPlaceLayers} from './map/place-layers.js';
import {geometryBounds,normalizeMapBounds} from './map/primitives.js';
import {attachMapLibreLocation} from './map/maplibre-location-overlay.js';
import {applyNavigationMap,followNavigationMap,overviewNavigationMap} from './map/navigation-map.js';
import type {NavigationState} from './map/navigation-controller.js';
import type {MapLocationSource,LocationStatus} from './map/map-location-service.js';
import type {LocationRecenterRequest} from './map/use-map-location.js';
import type {ExplorerCamera} from './model.js';
import {collectMapHits,preferMarkerHits,type MapHit,type MapHitCollection} from './map/map-hits.js';
import {osmFeatureHit} from './map/osm-feature-hit.js';
import type {MapContextPoint} from './MapContextMenu.js';
import {useMobileMapContextMenu} from './map/use-mobile-context-menu.js';
export type MapViewProps={
  style:StyleSpecification;features:GeoJSON.FeatureCollection;active?:boolean|undefined;
  hierarchyPlaces?:readonly FootprintPlace[];
  featuresAt?:(zoom:number,bounds:MapNodeViewportBoundsV1)=>GeoJSON.FeatureCollection;
  selectedId?:string|null|undefined;selectedGeometry?:unknown;initialCamera?:ExplorerCamera|undefined;
  onSelect:(id:string)=>void;onCamera?:(camera:ExplorerCamera)=>void;onBounds?:(bounds:[number,number,number,number],viewport?:MapNodeViewportBoundsV1)=>void;
  onZoom?:(zoom:number)=>void;
  tools?:ReactNode;offline?:boolean|undefined;onMapPoint?:(point:[number,number])=>boolean;
  onContextPoint?:(point:MapContextPoint)=>void;onMapHits?:(hits:MapHitCollection)=>void;cursor?:string;
  attach?:(map:LibreMap)=>void|(()=>void);onFrame?:(map:LibreMap)=>void;
  renderRevision?:unknown;access?:ExplorerAccess|undefined;footprints?:readonly MapContainerFootprint[]|undefined;
  containerColors?:ContainerBoundaryColors|undefined;highlightedColor?:string|undefined;
  selectionNode?:{node:MapNodeV1;maximumZoom?:number}|undefined;
  distancePoints?:readonly [number,number][];highlightedGeometry?:GeoJSON.Geometry|undefined;navigation?:NavigationState;onNavigationPan?:()=>void;
  /** The travel mode behind the follow camera's zoom. */navigationMode?:'walking'|'cycling'|'car'|undefined;
  /** Lets the follow camera pitch the map while guiding; otherwise the map stays flat. */allowPitch?:boolean|undefined;
  locationSource?:MapLocationSource;locationStatus?:LocationStatus;locationRecenterRequest?:LocationRecenterRequest;
  onLocate?:()=>void;onLocationOff?:()=>void;
  geographicSelection?:{name?:string;location:{coordinates:[number,number]};bounds:{west:number;south:number;east:number;north:number}|null}|undefined;
};
export function MapView(props:MapViewProps){
  const {t}=useExplorerLanguage(),container=useRef<HTMLDivElement>(null),map=useRef<LibreMap|null>(null);
  const access=useRef<ReturnType<typeof attachAccessPresentation>|undefined>(undefined);
  const latest=useRef(props),[error,setError]=useState(''),[revision,setRevision]=useState(0),[overlap,setOverlap]=useState<{id:string;name:string}[]>([]);
  const camera=useRef(props.initialCamera),privateCamera=useRef(false),centred=useRef(false),lastRoute=useRef<NavigationState['route']>(undefined);
  const placeData=useRef<{input:MapViewProps['featuresAt']|MapViewProps['features'];camera:string;selected:MapViewProps['selectedId'];data:GeoJSON.FeatureCollection}|undefined>(undefined);
  const touch=useMobileMapContextMenu((x,y)=>{const instance=map.current;if(!instance)return;const b=instance.getContainer().getBoundingClientRect(),point=instance.unproject([x-b.left,y-b.top]);latest.current.onContextPoint?.({coordinate:[point.lng,point.lat],x,y});},element=>element.tagName==='CANVAS');
  useLayoutEffect(()=>{latest.current=props;});
  const update=()=>{
    const instance=map.current;if(!instance?.getLayer('background'))return;
    const b=instance.getBounds(),p=latest.current;
    const input=p.featuresAt??p.features,view=[instance.getZoom(),b.getWest(),b.getSouth(),b.getEast(),b.getNorth()].join(',');
    if(placeData.current?.input!==input||placeData.current.camera!==view||placeData.current.selected!==p.selectedId){
      const data=p.featuresAt?.(instance.getZoom(),mapHierarchyViewport(instance,p.hierarchyPlaces??[]))??p.features;
      placeData.current={input,camera:view,selected:p.selectedId,data:{...data,features:data.features.map(feature=>({...feature,properties:{...feature.properties,
        selected:feature.properties?.selected===true||feature.properties?.id===p.selectedId}}))}};
    }
    const features=placeData.current.data;
    installPlaceLayers(instance,features);setMapSourceData(instance.getSource('rockdev-places') as GeoJSONSource,features);
    updateContainerFootprints(instance,p.footprints??[],p.containerColors);
    access.current?.update(p.access??{parkings:[],lines:[]},{interactive:!p.cursor,parkingLabel:t('Parking'),onParking:parking=>{
      const point=parking.coordinate;if(latest.current.onMapPoint?.(point))return;
      const hit:MapHit={key:'parking:'+parking.id,id:parking.id,name:parking.name,kind:'PARKING',objectType:'Parking',
        geometry:{type:'Point',coordinates:point},marker:true,properties:parking.properties??{}};
      if(latest.current.onMapHits)latest.current.onMapHits(collectMapHits([hit],{coordinate:point,zoom:instance.getZoom()}));
      else latest.current.onSelect(parking.id);
    }});
    const points=p.distancePoints??[],measurement:GeoJSON.FeatureCollection={type:'FeatureCollection',features:[
      ...(points.length>1?[{type:'Feature' as const,properties:{},geometry:{type:'LineString' as const,coordinates:[...points]}}]:[]),
      ...points.map((point,i)=>({type:'Feature' as const,properties:{label:String(i+1)},geometry:{type:'Point' as const,coordinates:point}}))]};
    if(!instance.getSource('rockexplorer-distance')){
      instance.addSource('rockexplorer-distance',{type:'geojson',data:measurement});
      instance.addLayer({id:'rockexplorer-distance-line',type:'line',source:'rockexplorer-distance',filter:['==',['geometry-type'],'LineString'],paint:{'line-color':'#e11d48','line-width':3}});
      instance.addLayer({id:'rockexplorer-distance-points',type:'circle',source:'rockexplorer-distance',filter:['==',['geometry-type'],'Point'],paint:{'circle-color':'#e11d48','circle-radius':5,'circle-stroke-color':'#fff','circle-stroke-width':2}});
      instance.addLayer({id:'rockexplorer-distance-labels',type:'symbol',source:'rockexplorer-distance',filter:['==',['geometry-type'],'Point'],layout:{'text-field':['get','label'],'text-font':[MAP_FONT],'text-size':13,'text-offset':[0,1.3]},paint:{'text-color':'#e11d48','text-halo-color':'white','text-halo-width':2}});
    }else setMapSourceData(instance.getSource('rockexplorer-distance') as GeoJSONSource,measurement);
    updateHitHighlight(instance,p.highlightedGeometry,p.highlightedColor);
    if(p.navigation){applyNavigationMap(instance,p.navigation);
      if(p.navigation.route&&p.navigation.route!==lastRoute.current&&!p.navigation.follow){const bounds=p.navigation.route.bbox;instance.fitBounds([[bounds.sw.lng,bounds.sw.lat],[bounds.ne.lng,bounds.ne.lat]],{padding:70,maxZoom:17});}lastRoute.current=p.navigation.route;}
    p.onFrame?.(instance);
  };
  useMapRenderer({container,map,active:props.active,compositionLabels:{loading:t('Loading map…'),delayed:t('The map is taking longer than expected to load.'),retry:t('Retry')},prepare:()=>({options:{style:latest.current.style,
    center:camera.current?.center??[0,20],zoom:camera.current?.zoom??2,bearing:camera.current?.bearing??0,
    pitch:0,maxPitch:0,attributionControl:false},attach:instance=>{
      access.current=attachAccessPresentation(instance);
      let detachLocation:(()=>void)|undefined;
      const report=()=>{const b=instance.getBounds(),c=instance.getCenter();camera.current={center:[c.wrap().lng,c.lat],zoom:instance.getZoom(),bearing:instance.getBearing(),pitch:0};
        latest.current.onBounds?.(normalizeMapBounds([b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]),mapHierarchyViewport(instance,latest.current.hierarchyPlaces??[]));
        latest.current.onZoom?.(camera.current.zoom);
        if(!privateCamera.current&&!latest.current.navigation?.follow)latest.current.onCamera?.(camera.current);};
      instance.on('style.load',()=>{installPoiIcons(instance);installOutdoorImages(instance);update();detachLocation?.();
        if(latest.current.locationSource)detachLocation=attachMapLibreLocation(instance,latest.current.locationSource);setRevision(n=>n+1);report();});
      const hitLayers=['rockdev-places',ACCESS_PATH_LAYER,CONTAINER_SOURCE+'-fill',CONTAINER_SOURCE+'-line'];
      instance.on('click',event=>{if(touch.suppressNative()||latest.current.onMapPoint?.([event.lngLat.lng,event.lngLat.lat]))return;
        if(latest.current.onMapHits){
          const features=instance.queryRenderedFeatures([[event.point.x-3,event.point.y-3],[event.point.x+3,event.point.y+3]]),hits:MapHit[]=[];
          for(const feature of features.slice(0,2000)){
            if(feature.source==='rockdev-places'&&feature.properties?.id){const p=feature.properties,id=String(p.id);
              hits.push({key:'place:'+id,id,name:String(p.name),kind:p.kind==='PARKING'?'PARKING':p.kind==='APPROACH'?'APPROACH':'PLACE',objectType:String(p.kind),geometry:feature.geometry,marker:feature.geometry.type==='Point',properties:p});
            }else if(feature.source===ACCESS_SOURCE&&feature.layer.id===ACCESS_PATH_LAYER&&feature.properties?.id){
              const p=feature.properties;hits.push({key:'approach:'+p.id,id:String(p.id),name:String(p.name),kind:'APPROACH',objectType:'Approach path',geometry:feature.geometry,properties:p});
            }else if(feature.source===CONTAINER_SOURCE&&feature.properties?.interactive===true&&feature.properties.id){
              const p=feature.properties;hits.push({key:'place:'+p.id,id:String(p.id),name:String(p.name),kind:'PLACE',objectType:String(p.kind),geometry:feature.geometry,properties:p});
            }else if(feature.source==='rockdev-thematic'&&feature.properties?.authoredTrail){
              try{const trail=JSON.parse(String(feature.properties.authoredTrail)) as {trailId:string;name:string;notes?:string;difficulty?:string;revision?:number};
                if(typeof trail.trailId==='string')hits.push({key:'rockdev-trail:'+trail.trailId,kind:'AUTHORED_TRAIL',id:trail.trailId,name:trail.name,objectType:'Rockdev trail',context:'Rockdev',geometry:feature.geometry,properties:{notes:trail.notes,difficulty:trail.difficulty??'Unknown',revision:trail.revision}});
              }catch{/* Ignore a malformed optional display record. */}
            }else {const hit=osmFeatureHit(feature);if(hit)hits.push(hit);}
          }
          const collection=preferMarkerHits(collectMapHits(hits,{coordinate:[event.lngLat.lng,event.lngLat.lat],zoom:Math.min(22,Math.ceil(instance.getZoom())+2),truncated:features.length>2000}));
          if(collection.hits.length)latest.current.onMapHits(collection);return;
        }
        const layers=hitLayers.filter(id=>instance.getLayer(id));if(!layers.length)return;
        const hits=instance.queryRenderedFeatures(event.point,{layers}),unique=new Map<string,{id:string;name:string}>();
        for(const hit of hits)if(hit.properties?.id)unique.set(String(hit.properties.id),{id:String(hit.properties.id),name:String(hit.properties.name)});
        if(unique.size>1){setOverlap([...unique.values()]);return;}setOverlap([]);const hit=[...unique.values()][0];if(hit)latest.current.onSelect(hit.id);});
      instance.on('contextmenu',event=>{if(touch.suppressNative())return;const box=instance.getContainer().getBoundingClientRect();latest.current.onContextPoint?.({coordinate:[event.lngLat.lng,event.lngLat.lat],x:box.left+event.point.x,y:box.top+event.point.y});});
      instance.on('mousemove',event=>{if(instance.isMoving())return;const layers=hitLayers.filter(id=>instance.getLayer(id));instance.getCanvas().style.cursor=latest.current.cursor||(layers.length&&instance.queryRenderedFeatures(event.point,{layers}).length?'pointer':'');});
      const manual=(event:{originalEvent?:unknown})=>{if(event.originalEvent){privateCamera.current=false;centred.current=false;latest.current.onNavigationPan?.();}};
      instance.on('dragstart',manual);instance.on('zoomstart',manual);instance.on('rotatestart',manual);
      instance.on('moveend',()=>{update();report();});
      const detach=latest.current.attach?.(instance);
      return()=>{access.current?.dispose();access.current=undefined;detachLocation?.();detach?.();};
    }}),onError:()=>setError(t('Map could not start. You can still browse the list.'))});
  const lastStyle=useRef(props.style);
  useEffect(()=>{if(lastStyle.current!==props.style){lastStyle.current=props.style;map.current?.setStyle(props.style);}},[props.style]);
  useEffect(update,[props.features,props.featuresAt,props.selectedId,props.distancePoints,props.highlightedGeometry,props.highlightedColor,props.containerColors,props.navigation,props.renderRevision,props.access,props.footprints,revision]);
  useEffect(()=>{
    const instance=map.current;if(!instance)return;
    const view=mapHierarchyViewport(instance,props.hierarchyPlaces??[]);
    latest.current.onBounds?.([view.west,view.south,view.east,view.north],view);
  },[props.hierarchyPlaces,revision]);
  useEffect(()=>{const instance=map.current;if(!instance||!props.navigation)return;
    followNavigationMap(instance,props.navigation,{mode:props.navigationMode,compassHeading:props.locationSource?.getSnapshot().heading});},[props.navigation]);
  const lastOverview=useRef(0);
  useEffect(()=>{const instance=map.current,revision=props.navigation?.overview??0;if(!instance||revision===lastOverview.current)return;lastOverview.current=revision;if(revision&&props.navigation)overviewNavigationMap(instance,props.navigation);},[props.navigation?.overview,revision]);
  useEffect(()=>{const instance=map.current;if(!instance)return;instance.setMaxPitch(props.allowPitch?60:0);if(!props.allowPitch&&instance.getPitch())instance.easeTo({pitch:0,duration:300});},[props.allowPitch,revision]);
  useEffect(()=>{if(map.current)map.current.getCanvas().style.cursor=props.cursor??'';},[props.cursor]);
  const focused=useRef<string|null|undefined>(undefined);
  useEffect(()=>{if(!props.selectedId){focused.current=null;return;}const instance=map.current,bounds=geometryBounds(props.selectedGeometry);
    const focusKey=props.selectedId+':'+JSON.stringify(props.selectionNode?.node.bounds??bounds);
    if(!instance||!bounds||focused.current===focusKey)return;focused.current=focusKey;privateCamera.current=false;centred.current=false;
    if(props.selectionNode){exploreMapNode(instance,props.selectionNode.node,{fitBounds:true,...(props.selectionNode.maximumZoom!==undefined?{maximumZoom:props.selectionNode.maximumZoom}:{})});return;}
    if(bounds[0]===bounds[2]&&bounds[1]===bounds[3])instance.easeTo({center:[bounds[0],bounds[1]],zoom:Math.max(instance.getZoom(),16),duration:300});
    else instance.fitBounds([[bounds[0],bounds[1]],[bounds[2],bounds[3]]],{padding:65,maxZoom:18,duration:350});
  },[props.selectedId,props.selectedGeometry,props.selectionNode,revision]);
  useEffect(()=>{const fix=props.locationRecenterRequest?.fix,instance=map.current;if(!fix||!instance)return;privateCamera.current=true;centred.current=true;
    const pixels=Math.max(48,Math.min(instance.getContainer().clientWidth,instance.getContainer().clientHeight)*.3),m=40075016.686/512*Math.cos(fix.coordinate[1]*Math.PI/180);
    instance.easeTo({center:fix.coordinate,zoom:fix.accuracy>50?Math.max(0,Math.min(16,Math.log2(m*pixels/fix.accuracy))):16,duration:300});
  },[props.locationRecenterRequest,revision]);
  useEffect(()=>{const entry=props.geographicSelection,instance=map.current;if(!entry||!instance)return;privateCamera.current=false;centred.current=false;
    const marker=new maplibregl.Marker({color:'#315c85'}).setLngLat(entry.location.coordinates).addTo(instance);marker.getElement().setAttribute('aria-label',t('Map place')+': '+(entry.name??''));
    if(entry.bounds){const b=entry.bounds;instance.fitBounds([[b.west,b.south],[b.east,b.north]],{padding:60,maxZoom:17,duration:500});}
    else instance.easeTo({center:entry.location.coordinates,zoom:Math.max(instance.getZoom(),15),duration:500});
    return()=>{marker.remove();};
  },[props.geographicSelection,revision]);
  return <div className="rockexplorer-map" onPointerDown={touch.onPointerDown} onPointerMove={touch.onPointerMove} onPointerUp={touch.onPointerUp} onPointerCancel={touch.onPointerCancel}><MapCanvas containerRef={container} aria-label={t('Climbing places map')}/>{props.tools}
    {props.onLocate?<div className="workspace-location-control"><LocationControl status={props.locationStatus} onClick={()=>{
      if(props.locationStatus==='DENIED'||props.locationStatus==='READY'&&centred.current){centred.current=false;props.onLocationOff?.();}else props.onLocate?.();}}/></div>:null}
    {overlap.length?<section className="map-distance-panel" aria-label={t('Choose an object')}><strong>{t('Choose an object')}</strong>{overlap.map(hit=><Button key={hit.id} type="link" onClick={()=>{setOverlap([]);props.onSelect(hit.id);}}>{hit.name}</Button>)}<Button onClick={()=>setOverlap([])}>{t('Close')}</Button></section>:null}
    {error?<Alert className="rockexplorer-map-message" type="warning" message={error} closable onClose={()=>setError('')}/>:null}
  </div>;
}
