import maplibregl,{type Map as LibreMap,type GeoJSONSource,type MapMouseEvent} from 'maplibre-gl';
import {MAP_FONT} from './map-annotations.js';
import {setMapSourceData} from './source-data.js';
export type ExplorerParkingMarker={id:string;name:string;coordinate:[number,number];properties?:Record<string,unknown>|undefined};
export type ExplorerApproachLine={id:string;name:string;coordinates:[number,number][];connectorRanges?:readonly (readonly [number,number])[]|undefined;preferred?:boolean|undefined;properties?:Record<string,unknown>|undefined};
export type ExplorerAccess={parkings:readonly ExplorerParkingMarker[];lines:readonly ExplorerApproachLine[]};
export type AccessActions={onParking?:(parking:ExplorerParkingMarker)=>void;onLine?:(line:ExplorerApproachLine,event:MapMouseEvent)=>void;
  interactive?:boolean;parkingLabel?:string};
export const ACCESS_SOURCE='rockdev-access-overlay';
export const ACCESS_PATH_LAYER='rockdev-access-paths';
export function readConnectorRanges(value:unknown,vertices:number):[number,number][]{
  if(!Array.isArray(value)||value.length>128)return [];
  const ranges:[number,number][]=[];let previous=0;
  for(const range of value){if(!Array.isArray(range)||range.length!==2)return [];
    const [from,to]=range;if(!Number.isInteger(from)||!Number.isInteger(to)||from<previous||to<=from||to>=vertices)return [];
    ranges.push([from,to]);previous=to;
  }return ranges;
}
export function accessLineFeatures(line:ExplorerApproachLine):GeoJSON.Feature[]{
  const pieces:{coordinates:[number,number][];connector:boolean}[]=[];let cursor=0;
  for(const [from,to] of readConnectorRanges(line.connectorRanges,line.coordinates.length)){
    if(from>cursor)pieces.push({coordinates:line.coordinates.slice(cursor,from+1),connector:false});
    pieces.push({coordinates:line.coordinates.slice(from,to+1),connector:true});cursor=to;
  }
  if(cursor<line.coordinates.length-1)pieces.push({coordinates:line.coordinates.slice(cursor),connector:false});
  return pieces.flatMap((piece,index):GeoJSON.Feature[]=>{
    const properties={...line.properties,id:line.id,lineId:line.id,preferred:line.preferred===true,connector:piece.connector,label:piece.connector?'':line.name,name:line.name};
    const feature:GeoJSON.Feature={type:'Feature',id:`${line.id}:${index}`,properties,geometry:{type:'LineString',coordinates:piece.coordinates}};
    return piece.connector?[feature,{type:'Feature',properties:{...properties,connectorEnd:true},geometry:{type:'Point',coordinates:piece.coordinates.at(-1)!}}]:[feature];
  });
}
/** One parking/approach renderer. Adapters supply records and authorized actions;
 * keyed markers survive viewport/data refreshes instead of being recreated. */
export function attachAccessPresentation(map:LibreMap){
  const markers=new Map<string,{marker:maplibregl.Marker;button:HTMLButtonElement;label:HTMLSpanElement;parking:ExplorerParkingMarker}>();
  let previous:ExplorerAccess|undefined,actions:AccessActions={},lines:readonly ExplorerApproachLine[]=[];
  const click=(event:MapMouseEvent)=>{if(actions.interactive===false||!actions.onLine||!map.getLayer(ACCESS_PATH_LAYER))return;
    const hit=map.queryRenderedFeatures(event.point,{layers:[ACCESS_PATH_LAYER]})[0],line=lines.find(p=>p.id===hit?.properties?.lineId);
    if(line)actions.onLine(line,event);};
  map.on('click',click);
  return {
    update(data:ExplorerAccess,next:AccessActions={}){
      actions=next;lines=data.lines;
      const changed=data!==previous;previous=data;
      if(changed||!map.getSource(ACCESS_SOURCE)){
        const features:GeoJSON.FeatureCollection={type:'FeatureCollection',features:lines.flatMap(accessLineFeatures)};
        const source=map.getSource(ACCESS_SOURCE) as GeoJSONSource|undefined;
        if(source)setMapSourceData(source,features);else{
          map.addSource(ACCESS_SOURCE,{type:'geojson',data:features});
          map.addLayer({id:'rockdev-access-path-casing',type:'line',source:ACCESS_SOURCE,paint:{'line-color':'#ffffff','line-opacity':.86,'line-width':['case',['boolean',['get','preferred'],false],8,6],'line-dasharray':['case',['boolean',['get','connector'],false],['literal',[1,2]],['literal',[1,0]]]}});
          map.addLayer({id:ACCESS_PATH_LAYER,type:'line',source:ACCESS_SOURCE,paint:{'line-color':['case',['boolean',['get','preferred'],false],'#f59e0b','#2f855a'],'line-width':['case',['boolean',['get','preferred'],false],5,3],'line-dasharray':['case',['boolean',['get','connector'],false],['literal',[1,2]],['literal',[1,0]]]}});
          map.addLayer({id:'rockdev-access-connector-ends',type:'circle',source:ACCESS_SOURCE,filter:['==',['get','connectorEnd'],true],paint:{'circle-radius':5,'circle-color':'#fff','circle-stroke-width':2,'circle-stroke-color':['case',['boolean',['get','preferred'],false],'#f59e0b','#2f855a']}});
          map.addLayer({id:'rockdev-access-path-labels',type:'symbol',source:ACCESS_SOURCE,layout:{'symbol-placement':'line-center','text-field':['get','label'],'text-size':13,'text-offset':[0,-1],
            'text-font':[MAP_FONT],'text-allow-overlap':false,'text-ignore-placement':false,'text-padding':4},paint:{'text-color':'#172b36','text-halo-color':'#ffffff','text-halo-width':2}});
        }
      }
      const current=new Set(data.parkings.map(p=>p.id));
      for(const [id,value] of markers)if(!current.has(id)){value.marker.remove();markers.delete(id);}
      for(const parking of data.parkings){
        let value=markers.get(parking.id);
        if(!value){
          const button=document.createElement('button'),label=document.createElement('span');button.type='button';button.className='rockexplorer-parking-marker';button.textContent='P';
          label.className='rockexplorer-parking-label';button.append(label);
          value={button,label,parking,marker:new maplibregl.Marker({element:button}).setLngLat(parking.coordinate).addTo(map)};markers.set(parking.id,value);
          button.addEventListener('click',event=>{event.stopPropagation();const item=markers.get(parking.id);if(item&&actions.interactive!==false)actions.onParking?.(item.parking);});
        }
        if(value.parking!==parking)value.marker.setLngLat(parking.coordinate);value.parking=parking;
        value.label.textContent=parking.name;value.button.title=parking.name;value.button.setAttribute('aria-label',`${actions.parkingLabel??'Parking'}: ${parking.name}`);
        value.button.style.pointerEvents=actions.interactive===false?'none':'';
      }
    },
    dispose(){map.off('click',click);for(const value of markers.values())value.marker.remove();markers.clear();},
  };
}
