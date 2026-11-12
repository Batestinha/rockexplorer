import type {PlaceKind,PlaceLifecycle} from './map/vocabulary.js';
import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js';
import {LEGEND_SYMBOL_SIZE,parkingPinPresentation,placeArtwork,sketchPresentation,veryRoughPresentation} from './map/place-artwork.js';
import {lifecyclePresentation,placeKindPresentation} from './map/presentation-registry.js';

/** Legend rows pass badge={false} so Sector, Area and Region stay plain letters. Map markers still pass a lifecycle. */
export function PlaceSymbol({kind,lifecycle,prospect,protectionStyle,facility,size=LEGEND_SYMBOL_SIZE,badge=true}:{kind:PlaceKind;lifecycle?:PlaceLifecycle;featureKind?:unknown;protectionStyle?:unknown;facility?:Parameters<typeof placeArtwork>[0]['facility'];prospect?:Parameters<typeof placeArtwork>[0]['prospect'];size?:number;badge?:boolean}) {
  const stage=lifecycle&&kind!=='CLIMBING_FACILITY'?lifecyclePresentation[lifecycle]:undefined, artwork=placeArtwork({kind,prospect,protectionStyle,facility});
  const stageBadge=badge&&stage?{color:stage.color,glyph:stage.glyph,ink:'#ffffff'}:undefined;
  if(artwork)return <PlaceArtworkSymbol artwork={artwork} badge={stageBadge} size={size}/>;
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 40 40">
    <circle cx="19" cy="19" r="15" fill="#315c3a" stroke="white" strokeWidth="2"/>
    <text x="19" y="19" dominantBaseline="central" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="13" fontWeight="bold">{placeKindPresentation[kind].badge}</text>
    {stageBadge?<><circle cx="33" cy="32" r="6" fill={stageBadge.color} stroke="white" strokeWidth="1.8"/>
      <text x="33" y="32.5" dominantBaseline="central" textAnchor="middle" fill="white" fontFamily="sans-serif" fontSize="10" fontWeight="bold">{stageBadge.glyph}</text></>:null}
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
