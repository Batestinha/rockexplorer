import {setSketchParkingEstimates} from '../../../dist/climbing/record-state.js';

/** CLIMBING_SKETCH_PARKINGS lets deliveries carry a parking the guide only draws, at SKETCH precision (user 2026-11-20).
 * The owner marks such a parking estimated (parkingEstimate GUIDE_SKETCH, core 2.6.6), which readers before 2.6.6 refuse:
 * RockDB's catalog, Rockdev's replica, editor and offline vaults. Rockdev web must have been live a few days, for saved
 * offline vaults; and Rockingest's assembler bundle (strict owner snapshots) must run core 2.6.6 or later. Off, a delivery
 * carrying one is refused (422 sketch_parkings_disabled) and no resolution issues GUIDE_SKETCH, whatever placed the parking. */
export function sketchParkingsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_SKETCH_PARKINGS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_SKETCH_PARKINGS must be off, or on:readers-checked:<who/when> after the readers check');
}
/** Read the flag once per process (API and operator alike) and set resolution to match, before any record is resolved. */
export function applySketchParkings(env:NodeJS.ProcessEnv):boolean{
  const enabled=sketchParkingsEnabled(env);setSketchParkingEstimates(enabled);return enabled;
}
