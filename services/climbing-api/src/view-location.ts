import {setRecordViewLocation} from '../../../dist/climbing/explorer.js';

/** CLIMBING_VIEW_LOCATION (2.9.0) lets a record view say whether the record and each child are placed on the map
 * (`located`), so a climb from a guide's "Por Localizar" list, or a container with nothing placed inside, reads
 * "Por localizar" instead of looking located (e7's ruling, 2026-11-21). Readers before core 2.9.0 refuse the field (the
 * view and its children are strict): RockDB, Rockdev and Rockdev's saved offline vaults must run 2.9.0 first. Off, the views
 * are as before and the apps fall back to what one record tells them (recordUnlocatedLocally). */
export function viewLocationEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_VIEW_LOCATION??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_VIEW_LOCATION must be off, or on:readers-checked:<who/when> after the readers check');
}
/** Read the flag once per process and set the record views to match, before any view is built. */
export function applyViewLocation(env:NodeJS.ProcessEnv):boolean{
  const enabled=viewLocationEnabled(env);setRecordViewLocation(enabled);return enabled;
}
