/** Roll forward strict readers and all views before separately enabling any of these write capabilities. */
export function partialPublicationEnabled(env:NodeJS.ProcessEnv,
  flag:'CLIMBING_PENDING_SOURCE_ASSESSMENTS'|'CLIMBING_PENDING_SOURCE_LINES'|'CLIMBING_MARKED_CLIFF_PLACEMENT'|'CLIMBING_MARKED_PUBLIC_REVIEW'|'CLIMBING_PROGRESSIVE_SEARCH_AREAS'):boolean{
  const value=env[flag]??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error(flag+' must be off, or on:readers-checked:<who/when> after the readers check');
}
