/** A sketch-placed point whose doubt exceeds this is "very rough" (user 2026-11-10): it stays visible but distinct,
 * is drawn inside its sector's existing boundary, and never shapes or expands any outline. One rule for owner and apps. */
export const VERY_ROUGH_METRES=500;
export function isVeryRough(spatial:{precision:string;horizontalUncertaintyMetres:number|null}):boolean{
  return spatial.precision==='SKETCH'&&spatial.horizontalUncertaintyMetres!==null&&spatial.horizontalUncertaintyMetres>VERY_ROUGH_METRES;
}
