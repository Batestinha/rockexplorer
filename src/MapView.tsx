import {VectorMapMarkers} from './VectorMapMarkers.js';
import {enableVectorTargets} from './map/demand-images.js';
import {vectorTarget} from './map/vector-markers.js';
import {hitsPin,placeLayout} from './map/marker-layout.js';
import { Alert, Button } from "@topomare/ui";
import {markedMapName} from './UnverifiedPresentation.js';
import {PASSAGE_KIND_LABELS} from "./ApproachPassages.js";
import {showObsoleteRecords,useShowObsoleteRecords,withoutObsoleteFeatures} from './map/obsolete-presentation.js';
import type {FootprintPlace} from './map/container-footprints.js';
import type {MapHierarchyExpansion,MapNodeViewportBoundsV1} from './map/hierarchy.js';
import {buildMapNodesV1,mapPlaceOverlapV1,type MapNodeOptionsV1} from './map/hierarchy.js';
import {updateHitHighlight} from './map/hit-highlight.js';
import {setMapSourceData} from './map/source-data.js';
import {attachAccessPresentation,ACCESS_SOURCE,ACCESS_PATH_LAYER,type ExplorerAccess,type ExplorerApproachLine,type ExplorerParkingMarker} from './map/access-presentation.js';
import {updateContainerFootprints,CONTAINER_SOURCE,type MapContainerFootprint,type ContainerBoundaryColors} from './map/container-footprints.js';
import {GROUP_BORDER_LAYERS,type ShownGroupBorder} from './map/group-borders.js';
import {accessSelection,chooseMapGroup,exploreMapNode,focusMapObject,mapHierarchyViewport,placeSelection,type AccessCameraRequest,type MapExploreOptions} from './map/selection-camera.js';
import {SelectionCameraIntent} from './map/camera-intent.js';
import type {MapNodeV1} from './map/hierarchy.js';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';

import maplibregl,{type Map as LibreMap,type MapMouseEvent,type StyleSpecification,type GeoJSONSource,type LngLatBoundsLike,type PaddingOptions,type PointLike} from 'maplibre-gl';
import {MapCanvas} from './MapCanvas.js';
import {LocationControl} from './LocationControl.js';
import {MapNavigation} from './MapNavigation.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {useMapRenderer} from './map/use-map-renderer.js';
import {installOutdoorImages} from './map/outdoor-map-style.js';
import {installPoiIcons,MAP_FONT} from './map/map-annotations.js';
import {installPlaceLayers,OBSOLETE_BADGE_LAYER} from './map/place-layers.js';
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
import {OVERLAP_FAN_MARKER_LAYER,localizeMapControls,updateOverlapFan} from './map/overlap-fan.js';
import {activateGymGroup,GYM_GROUP_MARKER_LAYER} from './map/gym-group-interaction.js';
import {attachMapLibreRasterRecovery} from './map/raster-recovery.js';
/** A camera another renderer or the application hands over; applied once per revision. */
export type MapCameraRequest={center:[number,number];zoom:number;bearing:number;revision:number};
export type MapClickDetail={point:MapMouseEvent['point'];originalEvent:MouseEvent};
/** Fit these points once per key, such as a drawn geometry or a sector's access. */
export type MapFrameRequest={key:string|number;coordinates:readonly [number,number][];padding?:number|PaddingOptions;maxZoom?:number;duration?:number};
/** Ease to a point once per key, at least as close as `minimumZoom`. */
export type MapFocusRequest={key:string|number;center:[number,number];zoom?:number;minimumZoom?:number;offset?:[number,number];duration?:number};
const hiddenAccess=new WeakMap<ExplorerAccess,ExplorerAccess>();
/** The same object while the input is unchanged, so the overlay does not redraw on every frame. */
function obsoleteHidden(access:ExplorerAccess):ExplorerAccess{
  let hidden=hiddenAccess.get(access);
  if(!hidden){hidden={parkings:access.parkings.filter(p=>!p.obsolete),lines:access.lines.filter(l=>!l.obsolete),
    ...(access.passages?{passages:access.passages.filter(p=>!p.obsolete)}:{})};hiddenAccess.set(access,hidden);}
  return hidden;
}
export type MapViewProps={
  style:StyleSpecification;features:GeoJSON.FeatureCollection;active?:boolean|undefined;
  /** Recreates the renderer when it changes, for applications whose style needs a fresh map (protocols, sources). */identity?:string|undefined;
  hierarchyPlaces?:readonly FootprintPlace[];hierarchyExpansion?:MapHierarchyExpansion|undefined;
  /** Passed to buildMapNodesV1 with the places: the other families' areas, so a click resolves the drawn nodes. */
  hierarchyOptions?:MapNodeOptionsV1|undefined;
  featuresAt?:(zoom:number,bounds:MapNodeViewportBoundsV1)=>GeoJSON.FeatureCollection;
  selectedId?:string|null|undefined;selectedGeometry?:unknown;initialCamera?:ExplorerCamera|undefined;cameraRequest?:MapCameraRequest|undefined;
  /** Called before a camera request is applied, so the application can settle what the handoff preserves. */onCameraRequest?:((request:MapCameraRequest)=>void)|undefined;
  /** Receives a reader of the live camera, for handoffs to other renderers. */onCameraReader?:((reader:(()=>ExplorerCamera|undefined)|undefined)=>void)|undefined;
  onSelect:(id:string)=>void;
  /** Resolves a marker click to its hierarchy node (a place, or the group overlapping it at this zoom) instead of a bare id. */onNodeSelect?:((node:MapNodeV1)=>void)|undefined;
  /** Which places compete for the overlap of a clicked place; all of them unless the application narrows it. */selectionPeers?:((clicked:FootprintPlace,other:FootprintPlace)=>boolean)|undefined;
  /** The count group fanned out so its members can be chosen. */fanNode?:MapNodeV1|undefined;
  exploreNode?:({node:MapNodeV1;revision:number}&MapExploreOptions)|undefined;
  frameRequests?:readonly MapFrameRequest[]|undefined;focusRequests?:readonly MapFocusRequest[]|undefined;
  onCamera?:(camera:ExplorerCamera)=>void;onBounds?:(bounds:[number,number,number,number],viewport?:MapNodeViewportBoundsV1)=>void;
  /** Every settled camera, including ones the map moved itself, with the hierarchy viewport above the inset. */onViewport?:((viewport:MapNodeViewportBoundsV1&{zoom:number},camera:ExplorerCamera)=>void)|undefined;
  onZoom?:((zoom:number)=>void)|undefined;
  /** Height of the application's bottom panel, kept clear by viewport and framing. */bottomInset?:number|undefined;
  tools?:ReactNode;offline?:boolean|undefined;
  /** Consumes a click before any selection; receives the pixel and native event as well. */onMapPoint?:(point:[number,number],detail:MapClickDetail)=>boolean;
  /** A click no marker, path or footprint claimed. */onUnhandledClick?:((point:[number,number],detail:MapClickDetail)=>void)|undefined;
  onContextPoint?:((point:MapContextPoint|undefined)=>void)|undefined;onMapHits?:((hits:MapHitCollection)=>void)|undefined;cursor?:string|undefined;
  /** Extra layers whose features show the pointer cursor. */hoverLayers?:readonly string[]|undefined;
  attach?:((map:LibreMap)=>void|(()=>void))|undefined;onFrame?:((map:LibreMap)=>void)|undefined;
  /** Each time a style has loaded and the shared layers are installed; the application adds its own here. */onStyleReady?:((map:LibreMap)=>void)|undefined;
  renderRevision?:unknown;access?:ExplorerAccess|undefined;
  /** Consumes a parking click before the shared handling; return true when handled. */onAccessParking?:((parking:ExplorerParkingMarker)=>boolean)|undefined;
  onAccessLine?:((line:ExplorerApproachLine,event:MapMouseEvent)=>void)|undefined;
  footprints?:readonly MapContainerFootprint[]|undefined;
  /** The borders of the sectors, areas and regions on show: a wash over what each one's members cover. */borders?:readonly ShownGroupBorder[]|undefined;
  containerColors?:ContainerBoundaryColors|undefined;highlightedColor?:string|undefined;
  /** Identity is available before geometry, so navigation can cancel a pending selection. */
  cameraSelectionKey?:string|null|undefined;
  /** Increment on a deliberate selection action, including reopening the same object. Never on data arrival. */
  selectionRevision?:number|undefined;
  selectionNode?:({node:MapNodeV1}&MapExploreOptions)|undefined;
  accessRequest?:AccessCameraRequest|undefined;
  distancePoints?:readonly [number,number][]|undefined;highlightedGeometry?:GeoJSON.Geometry|undefined;navigation?:NavigationState|undefined;onNavigationPan?:(()=>void)|undefined;
  /** The travel mode behind the follow camera's zoom. */navigationMode?:'walking'|'cycling'|'car'|undefined;
  /** Lets the camera pitch (guidance, terrain); otherwise the map stays flat. */allowPitch?:boolean|undefined;maxPitch?:number|undefined;
  /** A draggable marker the user places, such as a draft location. */draftMarker?:[number,number]|undefined;onDraftMarkerChange?:((coordinate:[number,number])=>void)|undefined;
  locationSource?:MapLocationSource|undefined;locationStatus?:LocationStatus|undefined;locationRecenterRequest?:LocationRecenterRequest|undefined;
  locationFollowing?:boolean|undefined;onLocate?:()=>void;onLocationOff?:()=>void;
  geographicSelection?:{name?:string;location:{coordinates:[number,number]};bounds:{west:number;south:number;east:number;north:number}|null}|undefined;
  /** The accessible name of the map region. */label?:string|undefined;canvasClassName?:string|undefined;
};
export function MapView(props:MapViewProps){
  const {t,kitControls}=useExplorerLanguage(),container=useRef<HTMLDivElement>(null),map=useRef<LibreMap|null>(null);
  const access=useRef<ReturnType<typeof attachAccessPresentation>|undefined>(undefined);
  const latest=useRef(props),[error,setError]=useState(''),[revision,setRevision]=useState(0),[sheetRevision,setSheetRevision]=useState(0),[overlap,setOverlap]=useState<{id:string;name:string;properties?:Record<string,unknown>|undefined}[]>([]);
  const camera=useRef(props.initialCamera),privateCamera=useRef(false),centred=useRef(false),lastRoute=useRef<NavigationState['route']>(undefined);
  const placeData=useRef<{input:MapViewProps['featuresAt']|MapViewProps['features'];camera:string;selected:MapViewProps['selectedId'];data:GeoJSON.FeatureCollection}|undefined>(undefined);
  const handoff=useRef<number|undefined>(undefined),draft=useRef<maplibregl.Marker|undefined>(undefined),labels=useRef(t);labels.current=t;
  const lastStyle=useRef(props.style);
  const selectionCamera=useRef(new SelectionCameraIntent());
  const accessRequest=props.accessRequest?.placeId===props.selectedId?props.accessRequest:undefined;
  const selectionKey=accessRequest?`access:${accessRequest.placeId}:${accessRequest.key}`:props.cameraSelectionKey===undefined?props.selectedId:props.cameraSelectionKey;
  // Opening a painted place must not wait for the application's detail request.
  // Custom record families supply their own selection node when their geometry is ready.
  const selectionNode=useMemo(()=>{
    if(accessRequest){
      const place=accessRequest.place??props.hierarchyPlaces?.find(place=>place.placeId===accessRequest.placeId);
      return place?accessSelection(place):undefined;
    }
    if(props.selectionNode)return props.selectionNode;
    if(selectionKey!==props.selectedId)return undefined;
    const place=props.hierarchyPlaces?.find(place=>place.placeId===props.selectedId);
    return place?placeSelection(place):undefined;
  },[accessRequest,props.selectionNode,props.hierarchyPlaces,props.selectedId,selectionKey]);
  const touch=useMobileMapContextMenu((x,y)=>{const instance=map.current;if(!instance)return;const b=instance.getContainer().getBoundingClientRect(),point=instance.unproject([x-b.left,y-b.top]);latest.current.onContextPoint?.({coordinate:[point.lng,point.lat],x,y});},element=>element.tagName==='CANVAS');
  useLayoutEffect(()=>{latest.current=props;});
  // The group somebody chose is open from the zoom its camera went to (hierarchy.ts `chosen`, kept with the map by
  // chooseMapGroup). A new choice forgets the last one before anything is drawn for it.
  useLayoutEffect(()=>{if(selectionCamera.current.select(selectionKey,props.selectionRevision)){if(map.current)chooseMapGroup(map.current,undefined);map.current?.stop();}},[selectionKey,props.selectionRevision]);
  const viewport=(instance:LibreMap)=>mapHierarchyViewport(instance,latest.current.hierarchyPlaces??[],latest.current.bottomInset);
  const update=()=>{
    const instance=map.current;if(!instance?.getLayer('background'))return;
    const b=instance.getBounds(),p=latest.current;
    const input=p.featuresAt??p.features,view=JSON.stringify([instance.getZoom(),b.getWest(),b.getSouth(),b.getEast(),b.getNorth(),viewport(instance).containerScreen,viewport(instance).chosen]);
    if(placeData.current?.input!==input||placeData.current.camera!==view||placeData.current.selected!==p.selectedId){
      const data=p.featuresAt?.(instance.getZoom(),viewport(instance))??p.features;
      placeData.current={input,camera:view,selected:p.selectedId,data:placeLayout(instance,{...data,features:data.features.map(feature=>({...feature,properties:{...feature.properties,
        selected:feature.properties?.selected===true||(p.selectedId!=null&&feature.properties?.id===p.selectedId)}}))})};
    }
    // Obsolete records are drawn unless the person chose to hide them ("Show obsolete records" in the legend).
    const showObsolete=showObsoleteRecords();
    const features=showObsolete?placeData.current.data:withoutObsoleteFeatures(placeData.current.data);
    installPlaceLayers(instance,features,t('Unverified'));setMapSourceData(instance.getSource('rockdev-places') as GeoJSONSource,features);
    updateContainerFootprints(instance,showObsolete?p.footprints??[]:(p.footprints??[]).filter(footprint=>!footprint.place.obsolete),p.containerColors,
      showObsolete?p.borders??[]:(p.borders??[]).filter(border=>!border.obsolete));
    updateOverlapFan(instance,p.fanNode);
    const shownAccess=p.access??{parkings:[],lines:[]};
    access.current?.update(showObsolete?shownAccess:obsoleteHidden(shownAccess),{interactive:!p.cursor,parkingLabel:t('Parking'),estimatedParkingLabel:t('Estimated parking'),unverifiedConnectorLabel:t('Unverified'),
      obsoleteLabel:t('Obsolete'),endsShortLabel:t('Ends {metres} m short of the sector'),
      approachLabel:t('Approach'),approachFromLabel:t('Approach from {parking}'),
      passageLabels:Object.fromEntries(Object.entries(PASSAGE_KIND_LABELS).map(([kind,label])=>[kind,t(label)])),onParking:parking=>{
      const point=parking.coordinate;if(latest.current.onAccessParking?.(parking)||latest.current.onMapPoint?.(point,{point:instance.project(point),originalEvent:new MouseEvent('click')}))return;
      const hit:MapHit={key:'parking:'+parking.id,id:parking.id,name:parking.name,kind:'PARKING',objectType:'Parking',
        geometry:{type:'Point',coordinates:point},marker:true,properties:parking.properties??{}};
      if(latest.current.onMapHits)latest.current.onMapHits(collectMapHits([hit],{coordinate:point,zoom:instance.getZoom()}));
      else latest.current.onSelect(parking.id);
    },...(p.onAccessLine?{onLine:p.onAccessLine}:{})});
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
      if(p.navigation.route&&p.navigation.route!==lastRoute.current&&!p.navigation.follow){selectionCamera.current.cancel();const bounds=p.navigation.route.bbox;instance.fitBounds([[bounds.sw.lng,bounds.sw.lat],[bounds.ne.lng,bounds.ne.lat]],{padding:70,maxZoom:17});}lastRoute.current=p.navigation.route;}
    p.onFrame?.(instance);
  };
  /** A marker click picks the highest-priority place under the pointer, then its overlap group when the application resolves nodes. */
  const selectPlace=(instance:LibreMap,point:PointLike):boolean=>{
    const p=latest.current;
    if(instance.getLayer(OVERLAP_FAN_MARKER_LAYER)){const fanned=instance.queryRenderedFeatures(point,{layers:[OVERLAP_FAN_MARKER_LAYER]})[0]?.properties?.id;
      if(typeof fanned==='string'){p.onSelect(fanned);return true;}}
    if(!instance.getLayer('rockdev-places'))return false;
    let best:{id:string;priority:number}|undefined;
    const layers=['rockdev-places',OBSOLETE_BADGE_LAYER].filter(id=>instance.getLayer(id));
    for(const hit of instance.queryRenderedFeatures(point,{layers})){
      if(!hitsPin(instance,point,hit))continue;
      const id=hit.properties?.id,priority=Number(hit.properties?.priority??0);
      if(typeof id==='string'&&(!best||priority>best.priority))best={id,priority};}
    if(!best)return false;
    const places=p.hierarchyPlaces??[],place=places.find(item=>item.placeId===best!.id);
    if(p.onNodeSelect&&place){
      const nodes=buildMapNodesV1(places,instance.getZoom(),viewport(instance),p.hierarchyExpansion,{...p.hierarchyOptions,selectedId:p.selectedId});
      const peers=p.selectionPeers?nodes.filter(node=>node.kind!=='PLACE'||places.some(other=>other.placeId===node.placeId&&p.selectionPeers!(place,other))):nodes;
      const node=nodes.find(item=>item.kind==='PLACE'&&item.placeId===best!.id),group=mapPlaceOverlapV1(peers,`place:${best.id}`,instance.getZoom(),places);
      if(group||node){p.onNodeSelect((group??node)!);return true;}
    }
    p.onSelect(best.id);return true;
  };
  useMapRenderer({container,map,navigationPosition:kitControls?false:'top-left',active:props.active,identity:props.identity,compositionLabels:{loading:t('Loading map…'),delayed:t('The map is taking longer than expected to load.'),retry:t('Retry')},prepare:()=>{
    const request=latest.current.cameraRequest,initial=request&&request.revision!==handoff.current?{center:request.center,zoom:request.zoom,bearing:request.bearing}:camera.current;
    lastStyle.current=latest.current.style;
    return {options:{style:latest.current.style,
    center:initial?.center??[0,20],zoom:initial?.zoom??2,bearing:initial?.bearing??0,
    pitch:0,maxPitch:0,attributionControl:false},attach:instance=>{
      enableVectorTargets(instance,vectorTarget);
      access.current=attachAccessPresentation(instance);
      const releaseRecovery=attachMapLibreRasterRecovery(instance);
      let detachLocation:(()=>void)|undefined;
      const report=()=>{const b=instance.getBounds(),c=instance.getCenter();camera.current={center:[c.wrap().lng,c.lat],zoom:instance.getZoom(),bearing:instance.getBearing(),pitch:instance.getPitch()};
        const view=viewport(instance);
        latest.current.onBounds?.(normalizeMapBounds([b.getWest(),b.getSouth(),b.getEast(),b.getNorth()]),view);
        latest.current.onZoom?.(camera.current.zoom);
        if(latest.current.active!==false)latest.current.onViewport?.({...view,zoom:camera.current.zoom},camera.current);
        if(!privateCamera.current&&!latest.current.navigation?.follow)latest.current.onCamera?.(camera.current);};
      instance.on('style.load',()=>{installPoiIcons(instance);installOutdoorImages(instance);update();detachLocation?.();
        if(latest.current.locationSource)detachLocation=attachMapLibreLocation(instance,latest.current.locationSource);
        localizeMapControls(instance.getContainer(),labels.current);latest.current.onStyleReady?.(instance);setRevision(n=>n+1);report();});
      const hitLayers=['rockdev-places',GYM_GROUP_MARKER_LAYER,ACCESS_PATH_LAYER,CONTAINER_SOURCE+GROUP_BORDER_LAYERS[0],CONTAINER_SOURCE+'-fill',CONTAINER_SOURCE+'-line',CONTAINER_SOURCE+'-sketch'];
      instance.on('click',event=>{if(touch.suppressNative())return;
        selectionCamera.current.cancel();
        const coordinate:[number,number]=[event.lngLat.lng,event.lngLat.lat],detail={point:event.point,originalEvent:event.originalEvent};
        latest.current.onContextPoint?.(undefined);
        if(latest.current.onMapPoint?.(coordinate,detail))return;
        if(activateGymGroup(instance,event.point,latest.current.hierarchyPlaces??[],node=>{
          const p=latest.current;
          if(p.onNodeSelect)p.onNodeSelect(node);
          else {
            const members=new Map((p.hierarchyPlaces??[]).map(place=>[place.placeId,place]));
            const children=node.children.map(child=>{
              const member=members.get(child.placeId), mark=member?.nameVerification;
              return {id:child.placeId,name:child.name,key:child.key,kind:'PLACE' as const,objectType:child.kind,
                geometry:{type:'Point' as const,coordinates:child.point},marker:true,
                properties:{disciplineMix:member?.disciplineMix,...(mark?{unverified:true,nameUnverifiedReason:mark.reason,nameUnverifiedNote:mark.note}:{})}};
            });
            if(p.onMapHits)p.onMapHits(collectMapHits(children,{coordinate:node.point,zoom:instance.getZoom()}));
            else setOverlap(children);
          }
        },latest.current.hierarchyExpansion,{...latest.current.hierarchyOptions,selectedId:latest.current.selectedId},latest.current.bottomInset))return;
        if(latest.current.onMapHits){
          const features=instance.queryRenderedFeatures([[event.point.x-6,event.point.y-6],[event.point.x+6,event.point.y+6]]),hits:MapHit[]=[];
          for(const feature of features.slice(0,2000)){
            if(feature.source==='rockdev-places'&&feature.properties?.id){const p=feature.properties,id=String(p.id);
              // The search square also meets names, which lie under their own marker and often across a neighbour's.
              // Only a marker the click itself reached counts as one (the square's 6 px and the pin's own 3).
              const point=feature.geometry.type==='Point',pin=point&&hitsPin(instance,event.point,feature,9);
              hits.push({key:'place:'+id,id,name:String(p.name),kind:p.kind==='PARKING'?'PARKING':p.kind==='APPROACH'?'APPROACH':'PLACE',objectType:String(p.kind),geometry:feature.geometry,marker:pin,...(point&&!pin?{label:true}:{}),properties:p});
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
          const collection=preferMarkerHits(collectMapHits(hits,{coordinate,zoom:Math.min(22,Math.ceil(instance.getZoom())+2),truncated:features.length>2000}));
          if(collection.hits.length)latest.current.onMapHits(collection);return;
        }
        if(selectPlace(instance,event.point))return;
        const layers=hitLayers.filter(id=>instance.getLayer(id));
        const hits=layers.length?instance.queryRenderedFeatures(event.point,{layers}):[],unique=new Map<string,{id:string;name:string}>();
        for(const hit of hits)if(hit.properties?.id)unique.set(String(hit.properties.id),{id:String(hit.properties.id),name:String(hit.properties.name)});
        if(unique.size>1){setOverlap([...unique.values()]);return;}setOverlap([]);const hit=[...unique.values()][0];
        if(hit)latest.current.onSelect(hit.id);else latest.current.onUnhandledClick?.(coordinate,detail);});
      instance.on('contextmenu',event=>{event.preventDefault();if(touch.suppressNative())return;const box=instance.getContainer().getBoundingClientRect();latest.current.onContextPoint?.({coordinate:[event.lngLat.lng,event.lngLat.lat],x:box.left+event.point.x,y:box.top+event.point.y});});
      instance.on('mousemove',event=>{if(instance.isMoving())return;const layers=[...hitLayers,OVERLAP_FAN_MARKER_LAYER,...(latest.current.hoverLayers??[])].filter(id=>instance.getLayer(id));instance.getCanvas().style.cursor=latest.current.cursor||(layers.length&&instance.queryRenderedFeatures(event.point,{layers}).length?'pointer':'');});
      const manual=(event:{originalEvent?:unknown})=>{if(event.originalEvent){selectionCamera.current.cancel();privateCamera.current=false;centred.current=false;latest.current.onNavigationPan?.();}};
      instance.on('movestart',event=>{manual(event);latest.current.onContextPoint?.(undefined);});
      instance.on('moveend',()=>{update();report();});
      const detach=latest.current.attach?.(instance);
      return()=>{access.current?.dispose();access.current=undefined;detachLocation?.();releaseRecovery();draft.current?.remove();draft.current=undefined;detach?.();};
    }};},onError:()=>setError(t('Map could not start. You can still browse the list.'))});
  useEffect(()=>{if(lastStyle.current!==props.style){lastStyle.current=props.style;map.current?.setStyle(props.style);}},[props.style]);
  useEffect(()=>{if(map.current)localizeMapControls(map.current.getContainer(),t);},[t,revision]);
  useEffect(()=>{const read=()=>{const instance=map.current;if(!instance)return camera.current;const c=instance.getCenter();return {center:[c.lng,c.lat] as [number,number],zoom:instance.getZoom(),bearing:instance.getBearing(),pitch:instance.getPitch()};};
    props.onCameraReader?.(read);return()=>props.onCameraReader?.(undefined);},[props.onCameraReader]);
  const showObsolete=useShowObsoleteRecords();
  useEffect(update,[showObsolete,props.features,props.featuresAt,props.selectedId,props.distancePoints,props.highlightedGeometry,props.highlightedColor,props.containerColors,props.navigation,props.renderRevision,props.access,props.footprints,props.borders,props.fanNode,props.onAccessLine,props.bottomInset,sheetRevision,revision]);
  useEffect(()=>{
    const instance=map.current;if(!instance)return;
    const view=viewport(instance);
    latest.current.onBounds?.([view.west,view.south,view.east,view.north],view);
    if(latest.current.onViewport&&props.active!==false){const c=instance.getCenter();latest.current.onViewport({...view,zoom:instance.getZoom()},{center:[c.lng,c.lat],zoom:instance.getZoom(),bearing:instance.getBearing(),pitch:instance.getPitch()});}
  },[props.hierarchyPlaces,props.bottomInset,sheetRevision,revision]);
  // The opening rule and container cameras read the bottom sheet from Rockexplorer's panel host (mapPanelBottomInset).
  // Opening, closing or dragging the sheet changes the visible map, so recompute what is open, as a moved camera would.
  useEffect(()=>{const host=map.current?.getContainer().closest('.rockexplorer-workspace')?.querySelector('[data-explorer-panel-host]');
    if(!host||typeof MutationObserver==='undefined')return;
    const observer=new MutationObserver(()=>setSheetRevision(n=>n+1));
    observer.observe(host,{attributes:true,attributeFilter:['hidden','data-sheet-detent']});return()=>observer.disconnect();
  },[revision]);
  useEffect(()=>{const instance=map.current,request=props.cameraRequest;if(!instance||props.active===false)return;instance.resize();
    if(!request||handoff.current===request.revision)return;const replacesCamera=handoff.current!==undefined;handoff.current=request.revision;privateCamera.current=false;centred.current=false;
    if(replacesCamera)selectionCamera.current.cancel();props.onCameraRequest?.(request);instance.stop();instance.jumpTo({center:request.center,zoom:request.zoom,bearing:request.bearing,pitch:0});
  },[props.active,props.cameraRequest,revision]);
  useEffect(()=>{const instance=map.current;if(!instance||!props.navigation)return;
    if(props.navigation.follow)selectionCamera.current.cancel();
    followNavigationMap(instance,props.navigation,{mode:props.navigationMode,compassHeading:props.locationSource?.getSnapshot().heading});},[props.navigation]);
  const lastOverview=useRef(0);
  useEffect(()=>{const instance=map.current,revision=props.navigation?.overview??0;if(!instance||revision===lastOverview.current)return;lastOverview.current=revision;if(revision&&props.navigation){selectionCamera.current.cancel();overviewNavigationMap(instance,props.navigation);}},[props.navigation?.overview,revision]);
  useEffect(()=>{const instance=map.current;if(!instance)return;instance.setMaxPitch(props.allowPitch?props.maxPitch??60:0);if(!props.allowPitch&&instance.getPitch())instance.easeTo({pitch:0,duration:300});},[props.allowPitch,props.maxPitch,revision]);
  useEffect(()=>{if(map.current)map.current.getCanvas().style.cursor=props.cursor??'';},[props.cursor]);
  // Data, access, resize and style updates do not create a second camera intention.
  useEffect(()=>{
    const instance=map.current,bounds=accessRequest?undefined:geometryBounds(props.selectedGeometry);
    if(!instance||!instance.getLayer('background')||props.active===false||(!selectionNode&&!bounds)||!selectionCamera.current.consume(selectionKey))return;
    privateCamera.current=false;centred.current=false;instance.stop();
    if(selectionNode){const zoom=exploreMapNode(instance,selectionNode.node,{fitBounds:true,...selectionNode,hierarchyPlaces:props.hierarchyPlaces,...(props.bottomInset!==undefined?{bottomInset:props.bottomInset}:{})});
      if(zoom!==undefined&&selectionNode.node.kind==='PLACE'&&(selectionNode as MapExploreOptions).direction!=='close')chooseMapGroup(instance,{placeId:selectionNode.node.placeId,zoom});
      return;}
    if(bounds)focusMapObject(instance,[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2],props.bottomInset);
  },[selectionKey,props.selectionRevision,props.selectedGeometry,selectionNode,props.active,props.bottomInset,revision]);
  const explored=useRef<number|undefined>(undefined);
  useEffect(()=>{const instance=map.current,request=props.exploreNode;if(!instance||!instance.getLayer('background')||props.active===false||!request||request.node.nextExpansionZoom===null||explored.current===request.revision)return;
    explored.current=request.revision;
    if(props.selectedId&&request.node.kind==='PLACE'&&request.direction!=='close'&&request.intent!=='overview'){
      if(request.node.placeId!==props.selectedId||!selectionCamera.current.consume(selectionKey))return;
    }else selectionCamera.current.cancel();
    privateCamera.current=false;centred.current=false;instance.stop();
    exploreMapNode(instance,request.node,{...request,...(props.bottomInset!==undefined?{bottomInset:props.bottomInset}:{})});
    const c=instance.getCenter();latest.current.onViewport?.({...viewport(instance),zoom:instance.getZoom()},{center:[c.lng,c.lat],zoom:instance.getZoom(),bearing:instance.getBearing(),pitch:instance.getPitch()});
  },[props.exploreNode?.revision,props.active,revision]);
  const framed=useRef(new Map<string|number,true>()),focusedKeys=useRef(new Map<string|number,true>());
  useEffect(()=>{const instance=map.current;if(!instance||props.active===false)return;
    for(const request of props.frameRequests??[]){if(framed.current.has(request.key)||!request.coordinates.length)continue;framed.current.set(request.key,true);
      selectionCamera.current.cancel();const bounds=new maplibregl.LngLatBounds();for(const coordinate of request.coordinates)bounds.extend(coordinate);
      instance.fitBounds(bounds as LngLatBoundsLike,{padding:request.padding??40,maxZoom:request.maxZoom??18,duration:request.duration??250});}
  },[props.frameRequests,props.active,revision]);
  useEffect(()=>{const instance=map.current;if(!instance||props.active===false)return;
    for(const request of props.focusRequests??[]){if(focusedKeys.current.has(request.key))continue;focusedKeys.current.set(request.key,true);privateCamera.current=false;centred.current=false;
      selectionCamera.current.cancel();instance.easeTo({center:request.center,zoom:request.zoom??Math.max(instance.getZoom(),request.minimumZoom??instance.getZoom()),...(request.offset?{offset:request.offset}:{}),duration:request.duration??500});}
  },[props.focusRequests,props.active,revision]);
  useEffect(()=>{const instance=map.current,point=props.draftMarker;if(!instance)return;
    if(!point){draft.current?.remove();draft.current=undefined;return;}
    if(!draft.current){const marker=new maplibregl.Marker({subpixelPositioning:true,color:'#d4380d',draggable:true}).setLngLat(point).addTo(instance);
      marker.on('dragend',()=>{const c=marker.getLngLat();latest.current.onDraftMarkerChange?.([c.lng,c.lat]);});draft.current=marker;}
    else draft.current.setLngLat(point);
  },[props.draftMarker?.[0],props.draftMarker?.[1],revision]);
  useEffect(()=>{const fix=props.locationRecenterRequest?.fix,instance=map.current;if(!fix||!instance||props.active===false)return;privateCamera.current=true;centred.current=true;
    selectionCamera.current.cancel();
    const pixels=Math.max(48,Math.min(instance.getContainer().clientWidth,instance.getContainer().clientHeight)*.3),m=40075016.686/512*Math.cos(fix.coordinate[1]*Math.PI/180);
    instance.easeTo({center:fix.coordinate,zoom:fix.accuracy>50?Math.max(0,Math.min(16,Math.log2(m*pixels/fix.accuracy))):16,duration:300});
  },[props.locationRecenterRequest,revision]);
  useEffect(()=>{const entry=props.geographicSelection,instance=map.current;if(!entry||!instance||props.active===false)return;privateCamera.current=false;centred.current=false;
    selectionCamera.current.cancel();
    const marker=new maplibregl.Marker({subpixelPositioning:true,color:'#315c85'}).setLngLat(entry.location.coordinates).addTo(instance);marker.getElement().setAttribute('aria-label',t('Map place')+': '+(entry.name??''));
    if(entry.bounds){const b=entry.bounds;instance.fitBounds([[b.west,b.south],[b.east,b.north]],{padding:60,maxZoom:17,duration:500});}
    else instance.easeTo({center:entry.location.coordinates,zoom:Math.max(instance.getZoom(),15),duration:500});
    return()=>{marker.remove();};
  },[props.geographicSelection,props.active,revision]);
  return <div className="rockexplorer-map" onPointerDown={touch.onPointerDown} onPointerMove={touch.onPointerMove} onPointerUp={touch.onPointerUp} onPointerCancel={touch.onPointerCancel}><MapCanvas containerRef={container} className={props.canvasClassName??''} aria-label={props.label??t('Climbing places map')}/>
    {props.active!==false&&map.current?<VectorMapMarkers map={map.current}/>:null}
    {kitControls&&props.active!==false&&map.current?<MapNavigation map={map.current}/>:null}{props.tools}
    {props.onLocate?<div className="workspace-location-control"><LocationControl status={props.locationStatus} following={props.locationFollowing} onClick={()=>{
      if(props.locationFollowing!==undefined){if(props.locationFollowing)props.onLocationOff?.();else props.onLocate?.();return;}
      if(props.locationStatus==='DENIED'||props.locationStatus==='READY'&&centred.current){centred.current=false;props.onLocationOff?.();}else props.onLocate?.();}}/></div>:null}
    {overlap.length?<section className="map-distance-panel" aria-label={t('Choose an object')}><strong>{t('Choose an object')}</strong>{overlap.map(hit=><Button key={hit.id} variant="link" onClick={()=>{setOverlap([]);props.onSelect(hit.id);}}>{markedMapName(hit.name,hit.properties,t)}</Button>)}<Button onClick={()=>setOverlap([])}>{t('Close')}</Button></section>:null}
    {error?<Alert className="rockexplorer-map-message" tone="warning" title={error} dismissible onDismiss={()=>setError('')} />:null}
  </div>;
}
