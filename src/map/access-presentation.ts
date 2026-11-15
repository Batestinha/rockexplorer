import maplibregl,{type Map as LibreMap,type GeoJSONSource,type MapMouseEvent} from 'maplibre-gl';
import {MAP_FONT} from './map-annotations.js';
import {setMapSourceData} from './source-data.js';
import {clipLineAtArrival} from './approach-clip.js';
import {parkingPinPresentation} from './place-artwork.js';
export type ExplorerParkingMarker={id:string;name:string;coordinate:[number,number];properties?:Record<string,unknown>|undefined};
/** arrival: where the approach first reaches its sector (from the owning app). The line is drawn only up to it. */
export type ExplorerApproachLine={id:string;name:string;coordinates:[number,number][];arrival?:[number,number]|undefined;routeIds?:readonly string[]|undefined;connectorRanges?:readonly (readonly [number,number])[]|undefined;preferred?:boolean|undefined;properties?:Record<string,unknown>|undefined};
export type ExplorerAccess={parkings:readonly ExplorerParkingMarker[];lines:readonly ExplorerApproachLine[]};
export type AccessActions={onParking?:(parking:ExplorerParkingMarker)=>void;onLine?:(line:ExplorerApproachLine,event:MapMouseEvent)=>void;
  interactive?:boolean;parkingLabel?:string};
export const ACCESS_SOURCE='rockdev-access-overlay';
export const ACCESS_PATH_LAYER='rockdev-access-paths';
export const ACCESS_HOVER_LAYER='rockdev-access-hover';
export const APPROACH_COLOR='#7c3aed';
export const PREFERRED_APPROACH_COLOR='#e58b00';
export const APPROACH_HOVER_COLOR='#22d3ee';
// A supported line has at most 65,536 vertices. Adjacent legacy ranges are
// valid, so allow one range per edge; canonical presentation merges adjacency.
export const MAXIMUM_CONNECTOR_RANGES=65_535;
/** Dash lengths are in units of each layer's width. Keep the path, its casing
 * and hover strokes on the same physical pattern so white strokes do not fill gaps. */
export function accessLineDashArray(width:number,preferredWidth=width):maplibregl.ExpressionSpecification{
  return ['case',['boolean',['get','connector'],false],
    ['case',['boolean',['get','preferred'],false],['literal',[5/preferredWidth,10/preferredWidth]],['literal',[4/width,8/width]]],
    ['literal',[1,0]]];
}
export function readConnectorRanges(value:unknown,vertices:number):[number,number][]{
  if(!Number.isSafeInteger(vertices)||vertices<2||!Array.isArray(value)||
    value.length>Math.min(MAXIMUM_CONNECTOR_RANGES,vertices-1))return [];
  const ranges:[number,number][]=[];let previous=0;
  for(const range of value){if(!Array.isArray(range)||range.length!==2)return [];
    const [from,to]=range;if(!Number.isInteger(from)||!Number.isInteger(to)||from<previous||to<=from||to>=vertices)return [];
    ranges.push([from,to]);previous=to;
  }return ranges;
}
export function accessLineFeatures(input:ExplorerApproachLine):GeoJSON.Feature[]{
  const clipped=input.arrival?clipLineAtArrival(input.coordinates,input.arrival):undefined;
  // Ranges are read against the authored vertices, then cut at the arrival vertex.
  const ranges=readConnectorRanges(input.connectorRanges,input.coordinates.length).flatMap(([from,to]):[number,number][]=>
    !clipped?.reached?[[from,to]]:from>=clipped.lastVertex?[]:[[from,Math.min(to,clipped.lastVertex)]]);
  const line=clipped?.reached?{...input,coordinates:clipped.coordinates}:input;
  const pieces:{coordinates:[number,number][];connector:boolean}[]=[];let cursor=0;
  for(const [from,to] of ranges){
    if(from>cursor)pieces.push({coordinates:line.coordinates.slice(cursor,from+1),connector:false});
    pieces.push({coordinates:line.coordinates.slice(from,to+1),connector:true});cursor=to;
  }
  if(cursor<line.coordinates.length-1)pieces.push({coordinates:line.coordinates.slice(cursor),connector:false});
  return pieces.flatMap((piece,index):GeoJSON.Feature[]=>{
    const properties={...line.properties,id:line.id,lineId:line.id,preferred:line.preferred===true,connector:piece.connector,label:piece.connector?'':line.name,name:line.name};
    const feature:GeoJSON.Feature={type:'Feature',id:`${line.id}:${index}`,properties,geometry:{type:'LineString',coordinates:piece.coordinates}};
    return [feature];
  });
}
/** One parking/approach renderer. Adapters supply records and authorized actions;
 * keyed markers survive viewport/data refreshes instead of being recreated. */
export function attachAccessPresentation(map:LibreMap){
  const markers=new Map<string,{marker:maplibregl.Marker;button:HTMLButtonElement;label:HTMLSpanElement;parking:ExplorerParkingMarker}>();
  let previous:ExplorerAccess|undefined,actions:AccessActions={},lines:readonly ExplorerApproachLine[]=[];
  let hovered:string|undefined,frame=0,pointer:MapMouseEvent['point']|undefined;
  const highlight=(id:string|undefined)=>{
    if(id===hovered)return;hovered=id;
    const selected=lines.find(line=>line.id===id),routes=new Set(selected?.routeIds??[]);
    const ids=selected?lines.filter(line=>line.id===id||line.routeIds?.some(route=>routes.has(route))).map(line=>line.id):[];
    for(const layer of [ACCESS_HOVER_LAYER+'-halo',ACCESS_HOVER_LAYER])if(map.getLayer(layer))map.setFilter(layer,
      ['all',['in',['get','lineId'],['literal',ids]],['==',['geometry-type'],'LineString']]);
    // Own only this hover override; leave the application's drawing/hit cursor intact.
    map.getCanvas().classList.toggle('rockexplorer-approach-hover',Boolean(id));
  };
  const clearHover=()=>{if(frame)cancelAnimationFrame(frame);frame=0;pointer=undefined;highlight(undefined);};
  const hover=(event:MapMouseEvent)=>{
    if(!lines.length||actions.interactive===false||map.isMoving()){clearHover();return;}pointer=event.point;
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;
      const feature=pointer&&map.getLayer(ACCESS_PATH_LAYER)?map.queryRenderedFeatures([[pointer.x-10,pointer.y-10],[pointer.x+10,pointer.y+10]],{layers:[ACCESS_PATH_LAYER]})[0]:undefined;
      highlight(typeof feature?.properties?.lineId==='string'?feature.properties.lineId:undefined);
    });
  };
  const click=(event:MapMouseEvent)=>{if(actions.interactive===false||!actions.onLine||!map.getLayer(ACCESS_PATH_LAYER))return;
    const hit=map.queryRenderedFeatures(event.point,{layers:[ACCESS_PATH_LAYER]})[0],line=lines.find(p=>p.id===hit?.properties?.lineId);
    if(line)actions.onLine(line,event);};
  map.on('click',click);
  map.on('mousemove',hover);map.on('mouseout',clearHover);map.on('movestart',clearHover);
  return {
    update(data:ExplorerAccess,next:AccessActions={}){
      actions=next;lines=data.lines;
      const changed=data!==previous;previous=data;
      if(actions.interactive===false||hovered&&!lines.some(line=>line.id===hovered))clearHover();
      if(changed||!map.getSource(ACCESS_SOURCE)){
        const features:GeoJSON.FeatureCollection={type:'FeatureCollection',features:lines.flatMap(accessLineFeatures)};
        const source=map.getSource(ACCESS_SOURCE) as GeoJSONSource|undefined;
        if(source)setMapSourceData(source,features);else{
          map.addSource(ACCESS_SOURCE,{type:'geojson',data:features});
          const dash=accessLineDashArray(4,5);
          const color:maplibregl.ExpressionSpecification=['case',['boolean',['get','preferred'],false],PREFERRED_APPROACH_COLOR,APPROACH_COLOR];
          map.addLayer({id:'rockdev-access-path-casing',type:'line',source:ACCESS_SOURCE,paint:{'line-color':'#ffffff','line-opacity':.95,'line-width':['case',['boolean',['get','preferred'],false],9,8],'line-dasharray':accessLineDashArray(8,9)}});
          map.addLayer({id:ACCESS_PATH_LAYER,type:'line',source:ACCESS_SOURCE,paint:{'line-color':color,'line-width':['case',['boolean',['get','preferred'],false],5,4],'line-dasharray':dash}});
          map.addLayer({id:'rockdev-access-preferred-centre',type:'line',source:ACCESS_SOURCE,filter:['==',['get','preferred'],true],paint:{'line-color':'#fffdf7','line-width':1.2,'line-dasharray':accessLineDashArray(1.2,1.2)}});
          for(const [id,width,paintColor,opacity] of [[ACCESS_HOVER_LAYER+'-halo',13,'#fff',.9],[ACCESS_HOVER_LAYER,7,APPROACH_HOVER_COLOR,1]] as const)
            map.addLayer({id,type:'line',source:ACCESS_SOURCE,filter:['==',['get','lineId'],''],paint:{'line-color':paintColor,'line-width':width,'line-opacity':opacity,'line-dasharray':accessLineDashArray(width)}});
          map.addLayer({id:'rockdev-access-path-labels',type:'symbol',source:ACCESS_SOURCE,layout:{'symbol-placement':'line-center','text-field':['get','label'],'text-size':13,'text-offset':[0,-1],
            'text-font':[MAP_FONT],'text-allow-overlap':false,'text-ignore-placement':false,'text-padding':4},paint:{'text-color':'#172b36','text-halo-color':'#ffffff','text-halo-width':2}});
        }
      }
      // Background viewport/owner refreshes can replace equivalent records
      // while the pointer is stationary. Retain the highlighted route identity.
      if(changed&&hovered){const id=hovered;hovered=undefined;highlight(id);}
      const current=new Set(data.parkings.map(p=>p.id));
      for(const [id,value] of markers)if(!current.has(id)){value.marker.remove();markers.delete(id);}
      for(const parking of data.parkings){
        let value=markers.get(parking.id);
        if(!value){
          // The same parking pin the legend shows; its tip stands on the parking spot.
          const button=document.createElement('button'),pin=document.createElement('img'),label=document.createElement('span');button.type='button';button.className='rockexplorer-parking-marker';
          pin.className='rockexplorer-parking-pin';pin.src=parkingPinPresentation.url;pin.alt='';pin.draggable=false;
          label.className='rockexplorer-parking-label';button.append(pin,label);
          value={button,label,parking,marker:new maplibregl.Marker({element:button,anchor:'bottom'}).setLngLat(parking.coordinate).addTo(map)};markers.set(parking.id,value);
          button.addEventListener('click',event=>{event.stopPropagation();const item=markers.get(parking.id);if(item&&actions.interactive!==false)actions.onParking?.(item.parking);});
        }
        if(value.parking!==parking)value.marker.setLngLat(parking.coordinate);value.parking=parking;
        value.label.textContent=parking.name;value.button.title=parking.name;value.button.setAttribute('aria-label',`${actions.parkingLabel??'Parking'}: ${parking.name}`);
        value.button.style.pointerEvents=actions.interactive===false?'none':'';
      }
    },
    dispose(){clearHover();map.off('click',click);map.off('mousemove',hover);map.off('mouseout',clearHover);map.off('movestart',clearHover);for(const value of markers.values())value.marker.remove();markers.clear();},
  };
}
