/** 2.10.0 (e7 2026-11-21, Espinhaço): approaches may name the rocks they reach (APPROACH.rockIds). A climb lists first the
 * walks that reach its own rock, then its sector's other walks, each group in the order given. Without a rock, or when no
 * walk names one, the order is unchanged. */
export function approachesForRock<T extends {kind?:string;rockIds?:readonly string[]|undefined}>(records:readonly T[],rockId:string|null|undefined):T[]{
  if(!rockId)return [...records];
  const reaching=records.filter(r=>r.rockIds?.includes(rockId));
  return reaching.length?[...reaching,...records.filter(r=>!reaching.includes(r))]:[...records];
}
