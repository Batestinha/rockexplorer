import type { ReactNode } from "react";
import { LEGEND_SYMBOL_SIZE, SEARCH_LENS_COLOR, markerGeometry } from "./map/place-artwork.js";
import { leadBadge, type DiscoveryGroupFamily } from "./map/group-artwork.js";


/**
 * DOM twin of discoveryGroupImage, for legends: a search-area group is a plain magnifying glass holding its count; an
 * opportunity group is an amber diamond and a count.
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
  const badge=leadBadge(label)
  return svg(<>
    <rect x={badge.x} y="10" width={badge.width} height="20" rx="10" fill={badge.fill} stroke="white" strokeWidth="2.8"/>
    <rect x={badge.x} y="10" width={badge.width} height="20" rx="10" fill={badge.fill} stroke={badge.edge}/>
    <path d={badge.diamond} fill={badge.accent}/>
    <text x="24" y="20.6" textAnchor="middle" dominantBaseline="middle" fontFamily="sans-serif" fontWeight="bold"
      fontSize={badge.font} fill={badge.ink}>{label}</text>
  </>)
}
