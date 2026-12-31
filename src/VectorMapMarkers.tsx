import {memo,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Map as LibreMap} from 'maplibre-gl';
import {PlaceSymbol} from './PlaceSymbol.js';
import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js';
import {CountBadge,DiscoveryGroupSymbol} from './DiscoveryGroupSymbol.js';
import {MixRing} from './ObjectIcon.js';
import {vectorMarker,type VectorMarker} from './map/vector-markers.js';
import {isContainerKind,lifecyclePresentation} from './map/presentation-registry.js';
import {badgeBleed,badgeSlots} from './map/marker-badges.js';
import {isLeadArtwork} from './map/lead-artwork.js';
import {markerDisplaySize} from './map/marker-sizes.js';
import {mixedBoulder} from './map/group-artwork.js';
import {mixTotal} from './map/discipline-mix.js';
import {hasDiscArtwork} from './map/rock-art.js';
import {parkingPinPresentation,veryRoughPresentation} from './map/place-artwork.js';
import {obsoletePresentation} from './map/obsolete-presentation.js';
import {GYM_GROUP_MARKER_LAYER} from './map/gym-group-interaction.js';
import {markerPoint,screenAnchor} from './map/marker-layout.js';

// All glyphs share the same 40-unit origin. Legend symbols expand their
// viewBox on the badge side, so undo that inset without moving the face.
function Face({marker}:{marker:VectorMarker}){
  const {face,stage,steps,busted,count}=marker;
  if(face==='SEARCH_GROUP')return <g transform="translate(0 -13)"><DiscoveryGroupSymbol family="SEARCH_AREA" label={count!} size={40}/></g>;
  const lead=isLeadArtwork(face)&&face!=='LEAD';
  const inset=stage||lead?badgeBleed:0;
  const ringed=!!steps&&mixTotal(steps)>0;
  const kind=face==='ROCKS'?'CLIFF':face;
  const badge=stage?{...lifecyclePresentation[stage],ink:'#fff'}:undefined;
  return <>
    <g transform={`translate(${-inset} ${lead?-inset:0})`}>
      {kind==='PARKING'?<image href={parkingPinPresentation.url} width="40" height="40"/>:
       isContainerKind(kind)?<PlaceSymbol kind={kind} {...stage?{lifecycle:stage}:{}} size={40}/>:
       <PlaceArtworkSymbol artwork={kind} badge={badge} size={40} busted={!!busted}
         ringedFace={face==='ROCKS'||ringed&&hasDiscArtwork(kind)}/>}
    </g>
    {face==='ROCKS'&&mixedBoulder.map(([fill,d])=><path key={d} d={d} fill={fill}/>)}
    {steps&&<MixRing steps={steps}/>}
    {count&&<CountBadge label={count}/>}
  </>;
}

function Obsolete(){
  const {cx,cy,r}=badgeSlots.status;
  return <g transform={`translate(${cx} ${cy})`} stroke={obsoletePresentation.ink}>
    <circle r={r} fill={obsoletePresentation.badge} strokeWidth={r*.28}/>
    <path d={`M0 ${-r*.55}V0L${r*.42} ${r*.25}`} fill="none" strokeWidth={r*.2} strokeLinecap="round"/>
  </g>;
}

type Pin={key:string;placeId?:string;displayAnchorId?:string;image:string;point:[number,number];offset:unknown;offsetSize:number|undefined;selected:boolean;group:boolean;
  obsolete:boolean;veryRough:boolean;dimmed:boolean;sketch:boolean};
const Glyph=memo(function Glyph({image,obsolete,veryRough,sketch,dimmed}:Pick<Pin,'image'|'obsolete'|'veryRough'|'sketch'|'dimmed'>){
  const marker=vectorMarker(image);
  if(!marker)return null;
  const rough=veryRoughPresentation;
  const opacity=(obsolete?obsoletePresentation.markerOpacity:1)*
    (veryRough?rough.markerOpacity*(dimmed ? .6 : 1):dimmed ? .45 : sketch ? .7 : 1);
  return <>
    {veryRough&&<g strokeDasharray={rough.dash.join(' ')} fill="none" opacity={dimmed ? .45 : .95}>
      <circle cx="20" cy="20" r={40*rough.ringScale} stroke={rough.halo} strokeWidth={rough.ringWidth+rough.haloWidth}/>
      <circle cx="20" cy="20" r={40*rough.ringScale} stroke={rough.ring} strokeWidth={rough.ringWidth}/>
    </g>}
    <g opacity={opacity}><Face marker={marker}/></g>
    {obsolete&&<g opacity={dimmed ? .5 : 1}><Obsolete/></g>}
  </>;
});

const layers=[GYM_GROUP_MARKER_LAYER,'rockdev-places','rx-lead-cluster','rx-lead-symbol','rx-search-area-symbol','rx-search-area-group'];
const sources=new Set(['rockdev-places','rx-lead-groups','rx-leads','rx-search-areas','rx-search-area-groups']);
function visiblePins(map:LibreMap){
  const active=layers.filter(id=>map.getLayer(id));
  if(!active.length)return [];
  // Query only placed symbols. This respects native filtering, zoom limits,
  // tile replacement and drawing order, including across a style switch.
  const seen=new Set<string>(),pins:Pin[]=[];
  for(const f of map.queryRenderedFeatures({layers:active}).reverse()){
    const p=f.properties;
    if(f.geometry.type!=='Point'||!p)continue;
    const image=p.iconId??p.image;
    if(typeof image!=='string')continue;
    const key=JSON.stringify([f.layer.id,p.nodeKey??p.key??p.id??f.id??f.geometry.coordinates]);
    if(seen.has(key))continue;
    seen.add(key);
    pins.push({key,image,...(p.nodeKind==='PLACE'&&p.id?{placeId:String(p.id)}:{}),
      ...(p.displayAnchorId?{displayAnchorId:String(p.displayAnchorId)}:{}),point:markerPoint(f.geometry,p.markerPoint),offset:p.groupOffset??p.offset,offsetSize:p.offsetSize,
      group:p.nodeKind==='COUNT_GROUP'||!!p.members,selected:!!p.selected,obsolete:!!p.obsolete,
      veryRough:!!p.veryRough,sketch:!!p.sketch,dimmed:!!p.dimmed});
  }
  return pins;
}

function position(map:LibreMap,pin:Pin){
  const zoom=map.getZoom();
  const size=pin.group?Math.max(40,markerDisplaySize(zoom)):markerDisplaySize(zoom,pin.selected);
  const {x,y}=screenAnchor(map.project(pin.point),pin.offset,pin.offsetSize??size);
  return `translate(${x} ${y}) scale(${size/40}) translate(-20 -20)`;
}

/** A single pointer-transparent surface per map. Moving the camera only
 * changes SVG transforms. Native symbol boxes continue to receive all taps. */
export function VectorMapMarkers({map}:{map:LibreMap}){
  const surface=useRef<SVGSVGElement>(null);
  const [pins,setPins]=useState<Pin[]>([]);
  useLayoutEffect(()=>{
    let signature='',dirty=true,lastRead=0;
    const refresh=()=>{
      const next=visiblePins(map),identity=JSON.stringify(next);
      dirty=false;lastRead=performance.now();
      if(identity!==signature){signature=identity;setPins(next);}
    };
    const invalidate=()=>{dirty=true;};
    const sourceChanged=({sourceId}:{sourceId?:string})=>{if(sourceId&&sources.has(sourceId))dirty=true;};
    const render=()=>{
      if(dirty&&(!map.isMoving()||performance.now()-lastRead>100))refresh();
    };
    map.on('sourcedata',sourceChanged);
    map.on('styledata',invalidate);
    map.on('move',invalidate);
    map.on('render',render);
    map.on('idle',refresh);
    refresh();
    return ()=>{
      map.off('sourcedata',sourceChanged);
      map.off('styledata',invalidate);
      map.off('move',invalidate);
      map.off('render',render);
      map.off('idle',refresh);
    };
  },[map]);
  useLayoutEffect(()=>{
    const elements=surface.current!.children;
    const move=()=>{
      surface.current?.setAttribute('data-zoom',map.getZoom().toFixed(5));
      pins.forEach((pin,i)=>elements[i]?.setAttribute('transform',position(map,pin)));
    };
    move();
    map.on('move',move);
    return ()=>{map.off('move',move);};
  },[map,pins]);
  return createPortal(<svg ref={surface} data-map-markers="vector" aria-hidden="true" width="100%" height="100%"
    style={{position:'absolute',inset:0,pointerEvents:'none',overflow:'hidden'}}>
    {pins.map(({key,image,placeId,displayAnchorId,obsolete,veryRough,sketch,dimmed})=>
      <g key={key} data-pin={image} data-place-id={placeId} data-display-anchor={displayAnchorId}>
      <Glyph image={image} obsolete={obsolete} veryRough={veryRough} sketch={sketch} dimmed={dimmed}/>
    </g>)}
  </svg>,map.getCanvasContainer());
}
