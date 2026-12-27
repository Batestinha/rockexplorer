/** Describe only the paint pass that carries meaning. Its casings, labels,
 * hit targets and selection effects must not produce duplicate entries. */
export type LegendStop={value:string|number;color:string};
export type LegendRamp={id:string;title:string;units?:string|null|undefined;legend:readonly LegendStop[]};
export type LegendLayer=
  | 'road'|'context-road'|'trail'|'legacy-trail'|'ferrata'|'official'|'authored'
  | 'water'|'seasonal'|'contours'|'marker'|'sketch'|'rough'|'footprint'|'access'
  | 'lead'|'search'|'obsolete-place'
  | {texture:string}
  | {overlay:string;key:string;title:string;color:string}
  | {ramp:LegendRamp}
  | {classes:Record<string,LegendStop>;id:string;title:string};
export const legendMetadata=(entry:LegendLayer)=>({'rockexplorer:legend':entry});
