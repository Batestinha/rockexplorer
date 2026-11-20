/** CLIMBING_GUIDE_DRAWINGS lets deliveries carry a guide's drawn topo (media kind GUIDE_DRAWING, core 2.7.1; user
 * 2026-11-20). Readers before 2.7.1 refuse that kind: RockDB, Rockdev (replica, editor, saved offline vaults) and
 * Rockingest's assembler bundle, which parses owner snapshots strictly. Rockdev web must have been live a few days. Off, a
 * delivery carrying one is refused (422 guide_drawings_disabled) before any proof or write. Nothing else creates one: the
 * owner refuses every person's write that adds, changes or removes a guide drawing. */
export function guideDrawingsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_GUIDE_DRAWINGS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_GUIDE_DRAWINGS must be off, or on:readers-checked:<who/when> after the readers check');
}
