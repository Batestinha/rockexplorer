import type { ReactNode } from "react";
import { LEGEND_SYMBOL_SIZE, OPPORTUNITY_COLOR, SEARCH_LENS_COLOR, markerGeometry } from "./map/place-artwork.js";
import { disciplineRing, opportunityGroupBadge, type DiscoveryGroupFamily } from "./map/group-artwork.js";
import { candidateStatusPresentation } from "./map/presentation-registry.js";

/**
 * DOM twin of discoveryGroupImage, for legends: a search-area group is a plain magnifying glass holding its count; an
 * opportunity group is a count ringed in amber with the "?" Opportunities badge.
 */
export function DiscoveryGroupSymbol({ family, label = "12", size = LEGEND_SYMBOL_SIZE }: {
  family: DiscoveryGroupFamily; label?: string; size?: number;
}) {
  const font = label.length > 3 ? 8 : label.length > 2 ? 10 : 12;
  const text = (x: number, y: number, fill: string) => <text x={x} y={y + 0.6} textAnchor="middle" dominantBaseline="middle"
    fontFamily="sans-serif" fontWeight="bold" fontSize={font} fill={fill}>{label}</text>;
  const svg = (children: ReactNode) => <svg className="discovery-group-symbol" data-family={family} aria-hidden="true"
    width={size} height={size} viewBox="0 0 40 40">{children}</svg>;
  if (family === "SEARCH_AREA") {
    const { cx, cy, r, handle } = markerGeometry.lens;
    return svg(<>
      <g strokeLinecap="round">
        <line x1={handle[0][0]} y1={handle[0][1]} x2={handle[1][0]} y2={handle[1][1]} stroke="#ffffff" strokeWidth="6.2"/>
        <line x1={handle[0][0]} y1={handle[0][1]} x2={handle[1][0]} y2={handle[1][1]} stroke={SEARCH_LENS_COLOR} strokeWidth="3.8"/>
      </g>
      <circle cx={cx} cy={cy} r={r} fill="#ffffff" stroke="#ffffff" strokeWidth="4.4"/>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={SEARCH_LENS_COLOR} strokeWidth="2.6"/>
      {text(cx, cy, "#1e293b")}
    </>);
  }
  const { cx, cy } = markerGeometry.centre, r = markerGeometry.disc.r, b = opportunityGroupBadge;
  const { color, glyph } = candidateStatusPresentation.UNREVIEWED;
  return svg(<>
    <circle cx={cx} cy={cy} r={r + 0.6} fill="#ffffff"/>
    <circle cx={cx} cy={cy} r={disciplineRing.radius} fill="none" stroke={OPPORTUNITY_COLOR} strokeWidth={disciplineRing.width}/>
    <circle cx={cx} cy={cy} r={r + 0.4} fill="none" stroke="rgba(58,36,0,.45)" strokeWidth="0.5"/>
    {text(cx - 0.8, cy, "#3a2400")}
    <circle cx={b.cx} cy={b.cy} r={b.r} fill={color} stroke="#ffffff" strokeWidth="1.6"/>
    <text x={b.cx} y={b.cy + 0.5} textAnchor="middle" dominantBaseline="middle" fontFamily="sans-serif" fontWeight="bold"
      fontSize={Math.round(b.r * 1.6)} fill="#ffffff">{glyph}</text>
  </>);
}
