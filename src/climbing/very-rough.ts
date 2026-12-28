/** Shared display classification for points, boundaries and access segments.
 * The reported uncertainty stays separate from provenance and development stage. */
export const VERY_ROUGH_METRES=500;
export type Certainty='PRECISE'|'APPROXIMATE'|'ESTIMATED'|'VERY_UNCERTAIN'|'UNKNOWN';
export function spatialCertainty(spatial:{precision:string;horizontalUncertaintyMetres:number|null}):Certainty{
  const {precision,horizontalUncertaintyMetres:radius}=spatial;
  if(!['PRECISE','APPROXIMATE','SKETCH','ESTIMATED','VERY_UNCERTAIN'].includes(precision))return 'UNKNOWN';
  if(radius!==null && (!Number.isFinite(radius)||radius<0))return 'UNKNOWN';
  if(precision==='VERY_UNCERTAIN'||(radius!==null&&radius>VERY_ROUGH_METRES))return 'VERY_UNCERTAIN';
  if(precision==='PRECISE'||precision==='APPROXIMATE')return precision;
  return 'ESTIMATED';
}
export function isVeryRough(spatial:Parameters<typeof spatialCertainty>[0]):boolean{
  return spatialCertainty(spatial)==='VERY_UNCERTAIN';
}
