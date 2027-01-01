import {reviewedJourney,referenceTrace,gapFeatures,TRACE_COLOR} from './walk-display.js';
import {positionStatus} from './marker-badges.js';
import {obsoletePresentation} from './obsolete-presentation.js';
import maplibregl,{type Map as LibreMap,type GeoJSONSource,type MapMouseEvent} from 'maplibre-gl';
import {MAP_FONT} from './map-annotations.js';
import {setMapSourceData} from './source-data.js';
import {clipLineAtArrival} from './approach-clip.js';
import {parkingPinPresentation} from './place-artwork.js';
import {passageRating,type ApproachPassage} from '../climbing/approach-passages.js';
import {givenApproachName} from '../climbing/approach-name.js';
export type ExplorerParkingMarker={id:string;name:string;estimated?:boolean|undefined;
  /** Awaiting an update from its producer: a grey pin, captioned "Obsolete". */obsolete?:boolean|undefined;
  /** Its name is an unverified reading (2.6.1): captioned "<name> · Unverified". */unverifiedName?:boolean|undefined;
  coordinate:[number,number];properties?:Record<string,unknown>|undefined};
/** arrival: where the approach first reaches its sector (from the owning app). The line is drawn only up to it. */
export type ExplorerApproachLine={id:string;name:string;coordinates:[number,number][];
  /** Metres the drawn walk stops short of its sector's border (owner terminal UNREACHED, 2.4.6): its label says so. */
  endsShortMetres?:number|undefined;arrival?:[number,number]|undefined;routeIds?:readonly string[]|undefined;connectorRanges?:readonly (readonly [number,number])[]|undefined;
  /** Connectors Valhalla definitely could not route (inside connectorRanges): dashed and labelled "Unverified". */
  unverifiedRanges?:readonly (readonly [number,number])[]|undefined;preferred?:boolean|undefined;
  /** Awaiting an update from its producer: grey and solid, labelled "Obsolete", never preferred. */obsolete?:boolean|undefined;
  /** Its name is an unverified reading (2.6.1): labelled "<name> · Unverified". */unverifiedName?:boolean|undefined;
  /** Its start parking's name (2.8.2): a walk without a name of its own is labelled "Approach from <parking>". */parkingName?:string|undefined;
  properties?:Record<string,unknown>|undefined};
/** A technical passage on a walk (2.8.0): a marker at its top and, when its bottom is known, a dashed drop to it. */
export type ExplorerPassageMarker={id:string;kind:string;point:[number,number];bottom?:[number,number]|undefined;high:boolean;
  /** Its approach awaits an update (hidden with the obsolete walks). */obsolete?:boolean|undefined};
export type ExplorerAccess={parkings:readonly ExplorerParkingMarker[];lines:readonly ExplorerApproachLine[];passages?:readonly ExplorerPassageMarker[]|undefined};
/** The markers of an approach's passages; one without a point is a badge on its card only. */
export function accessPassageMarkers(passages:readonly ApproachPassage[],options:{obsolete?:boolean|undefined}={}):ExplorerPassageMarker[]{
  return passages.flatMap(p=>p.position.point?[{id:p.passageId,kind:p.kind,point:[p.position.point[0],p.position.point[1]] as [number,number],
    ...(options.obsolete?{obsolete:true}:{}),
    ...(p.position.bottom?{bottom:[p.position.bottom[0],p.position.bottom[1]] as [number,number]}:{}),high:passageRating(p.kind)==='HIGH'}]:[]);
}
export const ACCESS_PASSAGE_SOURCE='rockdev-access-passages';
export function accessPassageFeatures(markers:readonly ExplorerPassageMarker[],labels:Readonly<Record<string,string>>={}):GeoJSON.FeatureCollection{
  return {type:'FeatureCollection',features:markers.flatMap((m):GeoJSON.Feature[]=>{const properties={id:m.id,kind:m.kind,high:m.high,label:labels[m.kind]??m.kind};
    return [...m.bottom?[{type:'Feature' as const,id:m.id+':drop',properties:{...properties,drop:true},geometry:{type:'LineString' as const,coordinates:[m.point,m.bottom]}}]:[],
      {type:'Feature',id:m.id,properties,geometry:{type:'Point',coordinates:m.point}}];})};
}
export type AccessActions={estimatedParkingLabel?:string|undefined;unverifiedConnectorLabel?:string|undefined;obsoleteLabel?:string|undefined;
  /** "Ends {metres} m short of the sector" with {metres} replaced. */endsShortLabel?:string|undefined;onParking?:(parking:ExplorerParkingMarker)=>void;onLine?:(line:ExplorerApproachLine,event:MapMouseEvent)=>void;
  interactive?:boolean;parkingLabel?:string;
  /** Each passage kind's translated name, for its map label (2.8.0). */passageLabels?:Readonly<Record<string,string>>|undefined;
  /** A walk without a name of its own (2.8.2): "Approach", and "Approach from {parking}" with {parking} replaced. */
  approachLabel?:string|undefined;approachFromLabel?:string|undefined};
export const ACCESS_SOURCE='rockdev-access-overlay';
export const ACCESS_PATH_LAYER='rockdev-access-paths';
export const ACCESS_HOVER_LAYER='rockdev-access-hover';
export const APPROACH_COLOR='#7c3aed';
export const PREFERRED_APPROACH_COLOR='#e58b00';
export const APPROACH_HOVER_COLOR='#22d3ee';
// A supported line has at most 65,536 vertices. Adjacent legacy ranges are
// valid, so allow one range per edge; canonical presentation merges adjacency.
export const MAXIMUM_CONNECTOR_RANGES=65_535;
/** Constant arrays avoid MapLibre truncating feature-driven fractional periods. */
export function accessConnectorDash(width:number,preferred=false):number[]{
  return (preferred?[5,10]:[4,8]).map(n=>n/width);
}
function accessStrokeLayers(map:LibreMap,id:string,width:number,preferredWidth:number,color:string|maplibregl.ExpressionSpecification,
  opacity:number|maplibregl.ExpressionSpecification=1,preferredOnly=false,hover=false){
  return ['solid','trace','connector','preferred-connector'].map(kind=>{
    const preferred=kind==='preferred-connector',connector=kind.endsWith('connector');
    const conditions:maplibregl.ExpressionSpecification[]=[['==',['boolean',['get','connector'],false],connector]];
    if(!connector)conditions.push(['==',['boolean',['get','referenceTrace'],false],kind==='trace']);
    if(connector)conditions.push(['==',['boolean',['get','preferred'],false],preferred]);
    if(preferredOnly)conditions.push(['==',['get','preferred'],true]);
    const filter:maplibregl.ExpressionSpecification=['all',...conditions];
    const layer=kind==='solid'?id:id+'-'+kind;
    map.addLayer({id:layer,type:'line',source:ACCESS_SOURCE,
      filter:hover?['all',filter,['==',['get','lineId'],'']]:filter,
      layout:{'line-cap':'butt','line-join':'round'},paint:{'line-color':color,'line-opacity':opacity,
        'line-width':connector?(preferred?preferredWidth:width):['case',['boolean',['get','preferred'],false],preferredWidth,width],
        'line-dasharray':kind==='trace'?[12/width,6/width]:connector?accessConnectorDash(preferred?preferredWidth:width,preferred):[1,0]}});
    return {id:layer,filter};
  });
}
/** Paint order (2026-11-20): every access layer paints its features in source order, so on a stretch two walks share the
 * later one covers the earlier. Obsolete walks go first, the preferred last, whatever order the adapter supplies; the sort
 * is stable, so lines of the same rank keep the adapter's order. */
export function orderedAccessLines<T extends Pick<ExplorerApproachLine,'preferred'|'obsolete'>>(lines:readonly T[]):T[]{
  const rank=(line:T)=>line.obsolete===true?0:line.preferred===true?2:1;
  return lines.map((line,index)=>({line,index})).sort((a,b)=>rank(a.line)-rank(b.line)||a.index-b.index).map(({line})=>line);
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
export function accessLineFeatures(input:ExplorerApproachLine,unverifiedLabel='Unverified',obsoleteLabel='Obsolete',
  endsShortLabel='Ends {metres} m short of the sector',approachLabel='Approach',approachFromLabel='Approach from {parking}'):GeoJSON.Feature[]{
  const journey=input.properties?.journey;
  // An inherited approach may predate journey metadata. A restricted
  // parking start still makes the recorded line reference-only.
  const blocked=input.properties?.parkingStartBlocked===true;
  const trace=!input.obsolete&&(blocked||referenceTrace(journey));
  // Only legacy walks use a sector-border hint. A reviewed line already
  // ends at its recorded endpoint, even for a complete connected journey.
  const clipped=input.arrival&&!blocked&&!reviewedJourney(journey)?clipLineAtArrival(input.coordinates,input.arrival):undefined;
  // Ranges are read against the authored vertices, then cut at the arrival vertex.
  const ranges=readConnectorRanges(input.connectorRanges,input.coordinates.length).flatMap(([from,to]):[number,number][]=>
    !clipped?.reached?[[from,to]]:from>=clipped.lastVertex?[]:[[from,Math.min(to,clipped.lastVertex)]]);
  const line=clipped?.reached?{...input,coordinates:clipped.coordinates}:input;
  const unverified=readConnectorRanges(input.unverifiedRanges,input.coordinates.length);
  const pieces:{coordinates:[number,number][];connector:boolean;unverified?:boolean}[]=[];let cursor=0;
  for(const [from,to] of ranges){
    if(from>cursor)pieces.push({coordinates:line.coordinates.slice(cursor,from+1),connector:false});
    pieces.push({coordinates:line.coordinates.slice(from,to+1),connector:true,
      ...(unverified.some(([a,b])=>from>=a&&to<=b)?{unverified:true}:{})});cursor=to;
  }
  if(cursor<line.coordinates.length-1)pieces.push({coordinates:line.coordinates.slice(cursor),connector:false});
  return pieces.flatMap((piece,index):GeoJSON.Feature[]=>{
    const obsolete=line.obsolete===true,own=givenApproachName(line.name)??(!blocked&&line.parkingName?approachFromLabel.replace('{parking}',line.parkingName):approachLabel),
      named=line.unverifiedName?`${own} · ${unverifiedLabel}`:own;
    const properties={...line.properties,id:line.id,lineId:line.id,referenceTrace:!!trace,preferred:line.preferred===true&&!obsolete&&!trace,connector:piece.connector,
      ...(piece.unverified?{unverified:true}:{}),...(obsolete?{obsolete:true}:{}),
      ...(line.endsShortMetres!==undefined?{endsShort:true}:{}),
      label:piece.unverified?unverifiedLabel:piece.connector?'':obsolete?`${named} · ${obsoleteLabel}`:
        line.endsShortMetres!==undefined?`${named} · ${endsShortLabel.replace('{metres}',String(Math.round(line.endsShortMetres)))}`:named,name:line.name,
      ...(line.unverifiedName?{unverifiedName:true}:{})};
    const feature:GeoJSON.Feature={type:'Feature',id:`${line.id}:${index}`,properties,geometry:{type:'LineString',coordinates:piece.coordinates}};
    return [feature];
  });
}
/** One parking/approach renderer. Adapters supply records and authorized actions;
 * keyed markers survive viewport/data refreshes instead of being recreated. */
export function attachAccessPresentation(map:LibreMap){
  const markers=new Map<string,{marker:maplibregl.Marker;button:HTMLButtonElement;label:HTMLSpanElement;parking:ExplorerParkingMarker}>();
  let previous:ExplorerAccess|undefined,actions:AccessActions={},lines:readonly ExplorerApproachLine[]=[],passageKey='';
  let hovered:string|undefined,frame=0,pointer:MapMouseEvent['point']|undefined;
  let hoverLayers:{id:string;filter:maplibregl.ExpressionSpecification}[]=[];
  const highlight=(id:string|undefined)=>{
    if(id===hovered)return;hovered=id;
    const selected=lines.find(line=>line.id===id),routes=new Set(selected?.routeIds??[]);
    const ids=selected?lines.filter(line=>line.id===id||line.routeIds?.some(route=>routes.has(route))).map(line=>line.id):[];
    for(const layer of hoverLayers)if(map.getLayer(layer.id))map.setFilter(layer.id,
      ['all',layer.filter,['in',['get','lineId'],['literal',ids]],['==',['geometry-type'],'LineString']]);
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
        const features:GeoJSON.FeatureCollection={type:'FeatureCollection',features:orderedAccessLines(lines).flatMap(line=>accessLineFeatures(line,actions.unverifiedConnectorLabel,actions.obsoleteLabel,actions.endsShortLabel,actions.approachLabel,actions.approachFromLabel))};
        const source=map.getSource(ACCESS_SOURCE) as GeoJSONSource|undefined;
        if(source)setMapSourceData(source,features);else{
          map.addSource(ACCESS_SOURCE,{type:'geojson',tolerance:0,data:features});
          const color:maplibregl.ExpressionSpecification=['case',['boolean',['get','obsolete'],false],obsoletePresentation.color,
            ['boolean',['get','referenceTrace'],false],TRACE_COLOR,
            ['boolean',['get','preferred'],false],PREFERRED_APPROACH_COLOR,APPROACH_COLOR];
          const fade:maplibregl.ExpressionSpecification=['case',['boolean',['get','obsolete'],false],obsoletePresentation.lineOpacity,1];
          accessStrokeLayers(map,'rockdev-access-path-casing',8,9,'#ffffff',['*',.95,fade]);
          accessStrokeLayers(map,ACCESS_PATH_LAYER+'-stroke',4,5,color,fade);
          accessStrokeLayers(map,'rockdev-access-preferred-centre',1.2,1.2,'#fffdf7',1,true);
          // Keep the public hit layer and route identity stable across pattern groups.
          map.addLayer({id:ACCESS_PATH_LAYER,type:'line',source:ACCESS_SOURCE,paint:{'line-color':color,'line-width':5,'line-opacity':0}});
          hoverLayers=[];
          for(const [id,width,paintColor,opacity] of [[ACCESS_HOVER_LAYER+'-halo',13,'#fff',.9],[ACCESS_HOVER_LAYER,7,APPROACH_HOVER_COLOR,1]] as const)
            hoverLayers.push(...accessStrokeLayers(map,id,width,width,paintColor,opacity,false,true));
          map.addLayer({id:'rockdev-access-path-labels',type:'symbol',source:ACCESS_SOURCE,layout:{'symbol-placement':'line-center','text-field':['get','label'],'text-size':13,'text-offset':[0,-1],
            // The preferred approach's name is placed first where labels collide; an obsolete one's last.
            'symbol-sort-key':['case',['boolean',['get','obsolete'],false],2,['boolean',['get','preferred'],false],0,1],
            'text-font':[MAP_FONT],'text-allow-overlap':false,'text-ignore-placement':false,'text-padding':4},paint:{'text-color':'#172b36','text-halo-color':'#ffffff','text-halo-width':2}});
        }
      }
      const gapSource=ACCESS_SOURCE+'-gaps',gaps=map.getSource(gapSource) as GeoJSONSource|undefined;
      if(changed||!gaps){
        const points:GeoJSON.FeatureCollection<GeoJSON.Point>={type:'FeatureCollection',features:lines.flatMap(gapFeatures)};
        if(gaps)setMapSourceData(gaps,points);
        else if(points.features.length){
          map.addSource(gapSource,{type:'geojson',data:points});
          map.addLayer({id:gapSource,type:'circle',source:gapSource,paint:{
            'circle-radius':6,'circle-color':'#ffffff','circle-stroke-width':3,'circle-stroke-color':TRACE_COLOR}});
        }
      }
      // Technical passages (2.8.0): drawn above the walks, a high one (rappel, via ferrata, climbing) red, the others amber.
      const labels=actions.passageLabels??{},key=JSON.stringify(labels),passages=map.getSource(ACCESS_PASSAGE_SOURCE) as GeoJSONSource|undefined;
      if(!passages||changed||key!==passageKey){passageKey=key;const data2=accessPassageFeatures(data.passages??[],labels);
        if(passages)setMapSourceData(passages,data2);else{
          map.addSource(ACCESS_PASSAGE_SOURCE,{type:'geojson',data:data2});
          const tone:maplibregl.ExpressionSpecification=['case',['boolean',['get','high'],false],'#b42318','#b7791f'];
          map.addLayer({id:'rockdev-access-passage-drops',type:'line',source:ACCESS_PASSAGE_SOURCE,filter:['==',['geometry-type'],'LineString'],
            layout:{'line-cap':'round'},paint:{'line-color':tone,'line-width':2.5,'line-dasharray':[1.5,1.5]}});
          map.addLayer({id:'rockdev-access-passages',type:'circle',source:ACCESS_PASSAGE_SOURCE,filter:['==',['geometry-type'],'Point'],
            paint:{'circle-radius':7,'circle-color':tone,'circle-stroke-color':'#ffffff','circle-stroke-width':2}});
          map.addLayer({id:'rockdev-access-passage-labels',type:'symbol',source:ACCESS_PASSAGE_SOURCE,filter:['==',['geometry-type'],'Point'],
            layout:{'text-field':['get','label'],'text-size':12,'text-offset':[0,1.3],'text-anchor':'top','text-font':[MAP_FONT],'text-padding':2},
            paint:{'text-color':'#172b36','text-halo-color':'#ffffff','text-halo-width':2}});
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
          positionStatus(button);label.className='rockexplorer-parking-label';button.append(pin,label);
          value={button,label,parking,marker:new maplibregl.Marker({subpixelPositioning:true,element:button,anchor:'bottom'}).setLngLat(parking.coordinate).addTo(map)};markers.set(parking.id,value);
          button.addEventListener('click',event=>{event.stopPropagation();const item=markers.get(parking.id);if(item&&actions.interactive!==false)actions.onParking?.(item.parking);});
        }
        if(value.parking!==parking)value.marker.setLngLat(parking.coordinate);value.parking=parking;
        const caption=[parking.name,...parking.unverifiedName?[actions.unverifiedConnectorLabel??'Unverified']:[],
          ...parking.estimated?[actions.estimatedParkingLabel??'Estimated parking']:[],
          ...parking.obsolete?[actions.obsoleteLabel??'Obsolete']:[]].join(' · ');
        value.button.classList.toggle('rockexplorer-parking-marker--obsolete',parking.obsolete===true);
        value.label.textContent=caption;value.button.title=caption;value.button.setAttribute('aria-label',`${actions.parkingLabel??'Parking'}: ${caption}`);
        value.button.style.pointerEvents=actions.interactive===false?'none':'';
      }
    },
    dispose(){clearHover();map.off('click',click);map.off('mousemove',hover);map.off('mouseout',clearHover);map.off('movestart',clearHover);for(const value of markers.values())value.marker.remove();markers.clear();},
  };
}
