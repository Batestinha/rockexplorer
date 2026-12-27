import {badgeBleed,countBox} from './map/marker-badges.js'
import type { ReactNode } from "react";
import { LEGEND_SYMBOL_SIZE, SEARCH_LENS_COLOR, markerGeometry } from "./map/place-artwork.js";
import {LeadGlyph} from "./PlaceArtworkSymbol.js";
import type {LeadArtwork} from "./map/lead-artwork.js";
import type { DiscoveryGroupFamily } from "./map/group-artwork.js";


/**
 * DOM twin of discoveryGroupImage, for legends: a search-area group is a plain magnifying glass with an external count; an
 * opportunity group is a shared lead face and an external count.
 */
export function DiscoveryGroupSymbol({ family, label = "12", size = LEGEND_SYMBOL_SIZE, artwork="LEAD" }: {
  family: DiscoveryGroupFamily; artwork?:LeadArtwork; label?: string; size?: number;
}) {
  const b=countBox(label)
  const left=family==='OPPORTUNITY'&&artwork!=='LEAD'?badgeBleed:0
  const width=left+b.x+b.width+2
  const svg = (children: ReactNode) => <svg className="discovery-group-symbol" data-family={family} aria-hidden="true"
    width={width*size/40} height={53*size/40} viewBox={`${-left} -13 ${width} 53`}>{children}
    <CountBadge label={label}/>
  </svg>;
  if (family === "SEARCH_AREA") {
    const { cx, cy, r, handle } = markerGeometry.lens;
    return svg(<>
      <g strokeLinecap="round">
        <line x1={handle[0][0]} y1={handle[0][1]} x2={handle[1][0]} y2={handle[1][1]} stroke="#ffffff" strokeWidth="6.2"/>
        <line x1={handle[0][0]} y1={handle[0][1]} x2={handle[1][0]} y2={handle[1][1]} stroke={SEARCH_LENS_COLOR} strokeWidth="3.8"/>
      </g>
      <circle cx={cx} cy={cy} r={r} fill="#ffffff" stroke="#ffffff" strokeWidth="4.4"/>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={SEARCH_LENS_COLOR} strokeWidth="2.6"/>
    </>);
  }
  return svg(<LeadGlyph artwork={artwork}/>);
}

export function CountBadge({label}:{label:string}){
  const b=countBox(label)
  return <g data-badge="count">
      <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={b.r} fill={b.fill} stroke="white" strokeWidth="1.5"/>
      <text x={b.x+b.width/2} y={b.y+b.r+.5} textAnchor="middle" dominantBaseline="middle"
        fontFamily="sans-serif" fontWeight="bold" fontSize={b.font} fill={b.ink}>{label}</text>
    </g>
}
