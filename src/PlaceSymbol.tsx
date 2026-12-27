import {useId} from 'react';
import {rockFace} from './map/rock-art.js';
import {badgedInitial,hierarchyArt} from './map/pictograms.js';
import type {PlaceKind,PlaceLifecycle} from './map/vocabulary.js';
import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js';
import {LEGEND_SYMBOL_SIZE,parkingPinPresentation,placeArtwork,sketchPresentation,veryRoughPresentation} from './map/place-artwork.js';
import {containerBadge,lifecyclePresentation} from './map/presentation-registry.js';

/** Legend rows pass badge={false} so Sector, Area and Region stay plain pictograms. Map markers still pass a lifecycle.
 * Search areas never carry a lifecycle badge; a busted one keeps its artwork, crossed out. */
export function PlaceSymbol({kind,lifecycle,prospect,sketch,protectionStyle,facility,size=LEGEND_SYMBOL_SIZE,badge=true}:{kind:PlaceKind;lifecycle?:PlaceLifecycle;featureKind?:unknown;sketch?:boolean;protectionStyle?:unknown;facility?:Parameters<typeof placeArtwork>[0]['facility'];prospect?:Parameters<typeof placeArtwork>[0]['prospect'];size?:number;badge?:boolean}) {
  const id=useId();
  const stage=lifecycle&&kind!=='CLIMBING_FACILITY'?lifecyclePresentation[lifecycle]??lifecyclePresentation.DEVELOPMENT_STARTED:undefined, artwork=placeArtwork({kind,prospect,sketch,protectionStyle,facility});
  const stageBadge=badge&&stage&&kind!=='SEARCH_AREA'?{color:stage.color,glyph:stage.glyph,ink:'#ffffff'}:undefined;
  if(artwork)return <PlaceArtworkSymbol artwork={artwork} badge={stageBadge} size={size} searchState={kind==='SEARCH_AREA'&&lifecycle==='BUSTED'?'SEARCHED':'OPEN'}/>;
  const art=hierarchyArt[kind==='REGION'||kind==='AREA'||kind==='SECTOR'?kind:'PLACE'];
  const {offsetX,offsetY,scale}=badgedInitial;
  const transform=stageBadge&&art!==hierarchyArt.PLACE?`translate(${offsetX} ${offsetY}) scale(${scale})`:undefined;
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 40 40" data-container={kind}>
    <defs><clipPath id={id}><circle cx="20" cy="20" r={rockFace.radius}/></clipPath></defs>
    <circle cx="20" cy="20" r={rockFace.radius} fill={art.background} stroke="white" strokeWidth="2"/>
    <g clipPath={`url(#${id})`}>{art.layers.map(([color,path])=><path key={path} transform={transform} d={path} fill={color} fillRule="evenodd"/>)}</g>
    {transform&&<circle cx={containerBadge.cx} cy={containerBadge.cy} r={containerBadge.r+badgedInitial.badgeClearance} fill={art.background}/>}
    {stageBadge?<><circle cx={containerBadge.cx} cy={containerBadge.cy} r={containerBadge.r} fill={stageBadge.color} stroke="white" strokeWidth="1.6"/>
      <text x={containerBadge.cx} y={containerBadge.cy+.5} dominantBaseline="central" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="8" fontWeight="bold">{stageBadge.glyph}</text></>:null}
  </svg>;
}

/** The parking pin, the same SVG the map marker and the 3D marker bitmaps draw. */
export function ParkingPinSymbol({size=LEGEND_SYMBOL_SIZE}:{size?:number}) {
  return <img className="legend-parking-pin place-artwork-symbol" data-artwork="PARKING" aria-hidden="true" alt="" src={parkingPinPresentation.url} width={size} height={size} draggable={false}/>;
}
/**
 * A marker placed by a guide's sketch: the plain marker with the grey ring the map draws just outside it.
 * The ring is drawn at the map's radius relative to the marker box, so the row matches the map.
 */
export function SketchRingSymbol({kind='BOULDER',size=LEGEND_SYMBOL_SIZE}:{kind?:PlaceKind;size?:number}) {
  const box=40,ring=box*sketchPresentation.ringScale,pad=Math.ceil(ring-box/2)+sketchPresentation.ringWidth,view=box+pad*2;
  return <svg className="legend-sketch-ring" data-sketch="ring" aria-hidden="true" width={size} height={size} viewBox={`${-pad} ${-pad} ${view} ${view}`}>
    <PlaceSymbol kind={kind} badge={false} size={box}/>
    <circle cx={box/2} cy={box/2} r={ring} fill="none" stroke={sketchPresentation.ring} strokeWidth={sketchPresentation.ringWidth*1.4} strokeOpacity=".95"/>
  </svg>;
}
/** A very rough sketch point: the faded marker, its grey sketch ring and the dashed ring the map draws beyond it. */
export function VeryRoughSymbol({kind='BOULDER',size=LEGEND_SYMBOL_SIZE}:{kind?:PlaceKind;size?:number}) {
  const box=40,inner=box*sketchPresentation.ringScale,outer=box*veryRoughPresentation.ringScale,
    pad=Math.ceil(outer-box/2)+veryRoughPresentation.ringWidth,view=box+pad*2;
  return <svg className="legend-very-rough" data-sketch="very-rough" aria-hidden="true" width={size} height={size} viewBox={`${-pad} ${-pad} ${view} ${view}`}>
    <g opacity={veryRoughPresentation.markerOpacity}><PlaceSymbol kind={kind} badge={false} size={box}/></g>
    <circle cx={box/2} cy={box/2} r={inner} fill="none" stroke={sketchPresentation.ring} strokeWidth={sketchPresentation.ringWidth*1.4} strokeOpacity=".95"/>
    <circle cx={box/2} cy={box/2} r={outer} fill="none" stroke={veryRoughPresentation.ring} strokeWidth={veryRoughPresentation.ringWidth*1.2}
      strokeDasharray={veryRoughPresentation.dash.join(' ')} strokeOpacity=".95"/>
  </svg>;
}
/** A container outlined only by its sketch: the dashed boundary the map draws, in the container's colour. */
export function SketchOutlineSymbol({color}:{color?:string|undefined}) {
  return <i className="legend-container-boundary" data-dashed="true" data-sketch="outline" aria-hidden="true" style={{borderColor:color??sketchPresentation.ring,marginLeft:0}}/>;
}
