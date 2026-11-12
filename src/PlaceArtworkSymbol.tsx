import { useId } from "react";
import { LEGEND_SYMBOL_SIZE, markerGeometry, markerArtworkGeometry, placeArtworkPresentation, protectionGearPresentation, type PlaceArtworkKey } from "./map/place-artwork.js";

import {protectionGearGeometry as gear} from "./map/protection-gear.js";

/** DOM twin of placeMarkerImage: the same plate, artwork, magnifier and badge geometry. */
export function PlaceArtworkSymbol({ artwork, badge, size = LEGEND_SYMBOL_SIZE }: {
  artwork: PlaceArtworkKey; badge?: { color: string; glyph: string; ink: string } | undefined; size?: number;
}) {
  const clip = useId(), presentation = placeArtworkPresentation[artwork], geometry = markerArtworkGeometry(artwork), { plate, badge: b, magnifier: m } = markerGeometry;
  return <svg className="discovery-candidate-symbol place-artwork-symbol" data-artwork={artwork} aria-hidden="true" width={size} height={size} viewBox="0 0 40 40">
    <defs><clipPath id={clip}><circle cx={plate.cx} cy={plate.cy} r={geometry.clipRadius}/></clipPath></defs>
    <circle cx={plate.cx} cy={plate.cy + .6} r={plate.r} fill="rgba(16,42,67,.25)"/>
    <circle cx={plate.cx} cy={plate.cy} r={plate.r} fill={geometry.background}/>
    <image href={presentation.url} x={geometry.x} y={geometry.y} width={geometry.width} height={geometry.height}
      preserveAspectRatio={geometry.fit} clipPath={`url(#${clip})`}/>
    <circle cx={plate.cx} cy={plate.cy} r={plate.r - 1.25} fill="none" stroke={presentation.ring} strokeWidth="2.5"/>
    {presentation.magnifier ? <g strokeLinecap="round">
      <line x1={m.handle[0][0]} y1={m.handle[0][1]} x2={m.handle[1][0]} y2={m.handle[1][1]} stroke="#ffffff" strokeWidth="4.2"/>
      <line x1={m.handle[0][0]} y1={m.handle[0][1]} x2={m.handle[1][0]} y2={m.handle[1][1]} stroke="#102a43" strokeWidth="2.4"/>
      <circle cx={m.cx} cy={m.cy} r={m.r} fill="rgba(255,255,255,.55)" stroke="#ffffff" strokeWidth="3.6"/>
      <circle cx={m.cx} cy={m.cy} r={m.r} fill="none" stroke="#102a43" strokeWidth="2"/>
    </g> : null}
    {presentation.protectionGear?<image data-protection-gear={presentation.protectionGear}
      href={protectionGearPresentation[presentation.protectionGear].url}
      x={gear.cx-gear.width/2} y={gear.cy-gear.height/2} width={gear.width} height={gear.height}/>:null}
    {badge ? <><circle cx={b.cx} cy={b.cy} r={b.r} fill={badge.color} stroke="white" strokeWidth="1.8"/>
      <text x={b.cx} y={b.cy + .5} dominantBaseline="central" textAnchor="middle" fill={badge.ink}
        fontFamily="sans-serif" fontSize="10" fontWeight="bold">{badge.glyph}</text></> : null}
  </svg>;
}
