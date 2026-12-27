import {leadBadgeSlot,badgeBleed} from './map/marker-badges.js'
import {isLeadArtwork,leadBadgeScale,leadLayers,type LeadArtwork} from './map/lead-artwork.js'
import { Fragment, useId, type ReactNode } from "react";
import { LEGEND_SYMBOL_SIZE, OPPORTUNITY_SCALE, SEARCH_LENS_COLOR, bustedStrike, lensArtBox, markerGeometry, markerOutlines, opportunityBadgeGeometry, placeArtworkPresentation,
  type PlaceArtworkKey, type SearchState, type StageBadge } from "./map/place-artwork.js";
import {rockFace} from './map/rock-art.js'

/** An outline grown around the artwork's own shape: one colour per ring, outermost first, then the art. */
function OutlineFilter({id,rings}:{id:string;rings:readonly {color:string;width:number}[]}) {
  return <filter id={id} x="-25%" y="-25%" width="150%" height="150%" colorInterpolationFilters="sRGB">
    {/* Filter primitives must be direct children of the filter: fragments, not groups. */}
    {rings.map((ring,index)=><Fragment key={index}>
      <feMorphology in="SourceAlpha" operator="dilate" radius={ring.width} result={`${id}-d${index}`}/>
      <feFlood floodColor={ring.color} result={`${id}-f${index}`}/><feComposite in={`${id}-f${index}`} in2={`${id}-d${index}`} operator="in" result={`${id}-c${index}`}/>
    </Fragment>)}
    <feMerge>{rings.map((_,index)=><feMergeNode key={index} in={`${id}-c${index}`}/>)}<feMergeNode in="SourceGraphic"/></feMerge>
  </filter>;
}

function DiscGlyph({presentation}:{presentation:{url:string;ring:string}}){
  const id=useId(),{centre,disc}=markerGeometry
  const {ring}=presentation
  return <>
    <defs><clipPath id={`${id}-disc`}><circle cx={centre.cx} cy={centre.cy} r={disc.r}/></clipPath></defs>
    <circle cx={centre.cx} cy={centre.cy + .6} r={disc.r} fill="rgba(16,42,67,.25)"/>
    <circle cx={centre.cx} cy={centre.cy} r={disc.r} fill="#84cbe1"/>
    <image href={presentation.url} x={centre.cx - disc.r} y={centre.cy - disc.r} width={disc.r * 2} height={disc.r * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id}-disc)`}/>
    <circle cx={centre.cx} cy={centre.cy} r={disc.r + .7} fill="none" stroke="#ffffff" strokeWidth="1.4"/>
    <circle cx={centre.cx} cy={centre.cy} r={disc.r - .9} fill="none" stroke={ring} strokeWidth="1.8"/>
  </>
}

export function LeadGlyph({artwork}:{artwork:LeadArtwork}){
  const inset=20*(1-OPPORTUNITY_SCALE)
  const {cx,cy}=leadBadgeSlot
  const transform=artwork==='LEAD'
    ?`translate(${inset} ${inset}) scale(${OPPORTUNITY_SCALE})`
    :`translate(${cx} ${cy}) scale(${leadBadgeScale}) translate(-20 -20)`
  return <>
    {artwork==='MACHINE_CLIFF'?<DiscGlyph presentation={placeArtworkPresentation[artwork]}/>:
      artwork!=='LEAD'&&<g transform={`translate(${inset} ${inset}) scale(${OPPORTUNITY_SCALE})`} strokeLinejoin="round">
        {leadLayers(artwork).map((layer,i)=><path key={i} {...layer}/>)}
      </g>}
    <g data-badge="lead" transform={transform}>
      {leadLayers('LEAD').map((layer,i)=><path key={i} {...layer}/>)}
    </g>
  </>
}

/**
 * DOM twin of placeMarkerImage: the same 40-unit geometry, centred on the point. Places show their artwork with a
 * white outline (or filling a disc) and a lifecycle badge; opportunities amber-edged silhouettes; search areas a magnifying glass with what is searched for in its glass.
 */
export function PlaceArtworkSymbol({ artwork, ringedFace=false, badge, size = LEGEND_SYMBOL_SIZE, searchState = "OPEN", busted = false }: {
  artwork: PlaceArtworkKey; ringedFace?: boolean; badge?: StageBadge | undefined; size?: number; searchState?: SearchState; busted?: boolean;
}) {
  const id = useId(), presentation = placeArtworkPresentation[artwork], { centre, glyph, badge: b, lens } = markerGeometry;
  const box=artwork==='BOULDER'?rockFace.boulder:rockFace.disc
  const crossed = presentation.role === 'SEARCH' ? busted || searchState === 'SEARCHED' : presentation.role === 'OPPORTUNITY' && busted;
  const strike = (role: 'SEARCH' | 'OPPORTUNITY') => <g data-busted-strike="true" strokeLinecap="round">
    <line {...bustedStrike[role]} stroke={bustedStrike.edge} strokeWidth={bustedStrike.edgeWidth}/>
    <line {...bustedStrike[role]} stroke={bustedStrike.color} strokeWidth={bustedStrike.width}/>
  </g>;
  const top=isLeadArtwork(artwork)&&artwork!=='LEAD'?badgeBleed:0
  const bottom=badge&&presentation.role!=='SEARCH'?badgeBleed:0
  const width=40+Math.max(top,bottom),height=40+top+bottom
  const svg = (children: ReactNode) => <svg className="discovery-candidate-symbol place-artwork-symbol" data-artwork={artwork} data-role={presentation.role}
    data-busted={crossed || undefined} aria-hidden="true" width={size*width/40} height={size*height/40} viewBox={`${40-width} ${-top} ${width} ${height}`}>{children}</svg>;
  if (presentation.role === "SEARCH") {
    const color = SEARCH_LENS_COLOR;
    return svg(<g data-search-state={crossed ? 'SEARCHED' : searchState}>
      <defs><clipPath id={`${id}-glass`}><circle cx={lens.cx} cy={lens.cy} r={lens.glass}/></clipPath>
        <OutlineFilter id={`${id}-halo`} rings={[{color:"#ffffff",width:1.1}]}/></defs>
      <g strokeLinecap="round">
        <line x1={lens.handle[0][0]} y1={lens.handle[0][1]} x2={lens.handle[1][0]} y2={lens.handle[1][1]} stroke="#ffffff" strokeWidth="6.2"/>
        <line x1={lens.handle[0][0]} y1={lens.handle[0][1]} x2={lens.handle[1][0]} y2={lens.handle[1][1]} stroke={color} strokeWidth="3.8"/>
      </g>
      <circle cx={lens.cx} cy={lens.cy} r={lens.r} fill="rgba(255,255,255,.45)"/>
      {presentation.fillCircle
        ? <image href={presentation.url} x={lens.cx - lens.glass} y={lens.cy - lens.glass} width={lens.glass * 2} height={lens.glass * 2} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${id}-glass)`}/>
        : <image href={presentation.url} x={lensArtBox.cx - lensArtBox.width / 2} y={lensArtBox.cy - lensArtBox.height / 2} width={lensArtBox.width} height={lensArtBox.height}
          preserveAspectRatio="xMidYMid meet" filter={`url(#${id}-halo)`}/>}
      <circle cx={lens.cx} cy={lens.cy} r={lens.r} fill="none" stroke="#ffffff" strokeWidth="4.4"/>
      <circle cx={lens.cx} cy={lens.cy} r={lens.r} fill="none" stroke={color} strokeWidth="2.6"/>
      {crossed ? strike('SEARCH') : null}
    </g>);
  }
  const rings = markerOutlines(artwork);
  const stage = (at: { cx: number; cy: number; r: number }, shown: StageBadge) => <><circle cx={at.cx} cy={at.cy} r={at.r} fill={shown.color} stroke="white" strokeWidth="1.6"/>
    <text x={at.cx} y={at.cy + .5} dominantBaseline="central" textAnchor="middle" fill={shown.ink}
      fontFamily="sans-serif" fontSize={Math.round(at.r * 1.6)} fontWeight="bold">{shown.glyph}</text></>;
  if(isLeadArtwork(artwork))return svg(<>
    <LeadGlyph artwork={artwork}/>
    {badge && <g data-badge="status">{stage(opportunityBadgeGeometry,badge)}</g>}
    {crossed ? strike('OPPORTUNITY') : null}
  </>);
  return svg(<>
    <defs>{ringedFace ? <clipPath id={`${id}-disc`}><circle cx={centre.cx} cy={centre.cy} r={rockFace.radius}/></clipPath> : !presentation.fillCircle && <OutlineFilter id={`${id}-outline`} rings={rings}/>}</defs>
    {ringedFace ? <g clipPath={`url(#${id}-disc)`}>
      <circle cx={centre.cx} cy={centre.cy} r={rockFace.radius} fill={rockFace.background}/>
      <image href={presentation.url} {...box} preserveAspectRatio="none"/>
    </g> : presentation.fillCircle ? <DiscGlyph presentation={presentation}/> : <image href={presentation.url} x={centre.cx - glyph.width / 2} y={centre.cy - glyph.height / 2} width={glyph.width} height={glyph.height}
      preserveAspectRatio="xMidYMid meet" filter={`url(#${id}-outline)`}/>}
    {badge && presentation.role === "PLACE" ? stage(b, badge) : null}
  </>);
}
