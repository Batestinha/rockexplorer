import type {NetworkReader} from './approach-grading.js';

/** CLIMBING_APPROACH_EXPOSURE_V2 (docs/approach-exposure-sac.md): the derivations write approach metrics v2 (exposure from
 * SAC grades and technical passages) and rank an unknown exposure as moderate. Every reader accepts v2 from core 2.8.0;
 * the value names who checked them and when. Off (the default), the 2.4.4 v1 computation runs exactly as before.
 * Applied in the API and the operator before anything derives, like the sketch-parkings switch. */
export function approachExposureV2Enabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_APPROACH_EXPOSURE_V2??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_APPROACH_EXPOSURE_V2 must be off, or on:readers-checked:<who/when> after the readers are checked');
}
let state:{network:NetworkReader|undefined}|undefined;
/** The switch, with the network the grades are read from (FOLLOW edges); a preview may force it on without writing. */
export function applyApproachExposureV2(env:NodeJS.ProcessEnv,network?:NetworkReader){
  state=approachExposureV2Enabled(env)?{network}:undefined;return Boolean(state);
}
export function setApproachExposureV2(value:{network:NetworkReader|undefined}|undefined){state=value;}
export function approachExposureV2():{network:NetworkReader|undefined}|undefined{return state;}
