import {setRecordViewChildDetails} from '../../../dist/climbing/explorer.js';

/** CLIMBING_VIEW_CHILD_DETAILS lets a record view list each child climb's description, characteristics, stated equipment
 * condition and pitch count, so its topo row shows them (user, 2026-11-20). Readers before core 2.7.0 refuse them (strict
 * children): RockDB, Rockdev and Rockdev's saved offline vaults must run 2.7.0, Rockdev web live a few days. Off, a view
 * lists each child's name, grade and roped facts as before. */
export function viewChildDetailsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_VIEW_CHILD_DETAILS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_VIEW_CHILD_DETAILS must be off, or on:readers-checked:<who/when> after the readers check');
}
/** Read the flag once per process and set the record views to match, before any view is built. */
export function applyViewChildDetails(env:NodeJS.ProcessEnv):boolean{
  const enabled=viewChildDetailsEnabled(env);setRecordViewChildDetails(enabled);return enabled;
}
