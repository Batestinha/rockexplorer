/** CLIMBING_UNNAMED_APPROACHES (#145, e7 2026-11-20): whether the owner writes an unnamed approach or path segment as ''.
 * Every reader of owner records must run core ≥ 2.8.2 first, Rockingest's assembler bundle included (it parses snapshots
 * strictly, and up to 2.8.1 "A container needs a name"). Off (the default), the owner keeps writing the old placeholder,
 * so its output is byte-identical to before; the placeholder repair's apply also waits for this flag. The value names who
 * checked the readers and when. */
export function unnamedApproachesEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_UNNAMED_APPROACHES??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_UNNAMED_APPROACHES must be off, or on:readers-checked:<who/when> once every reader runs core 2.8.2');
}
let enabled=false;
export function applyUnnamedApproaches(env:NodeJS.ProcessEnv){enabled=unnamedApproachesEnabled(env);return enabled;}
export function setUnnamedApproaches(value:boolean){enabled=value;}
/** The name of an approach or segment no source names: '' once readers accept it, else the old English placeholder. */
export function unnamedApproachName(kind:'APPROACH'|'PATH_SEGMENT'):string{
  return enabled?'':kind==='APPROACH'?'Approach':'Approach segment';
}
