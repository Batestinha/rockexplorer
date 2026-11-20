/** CLIMBING_UNVERIFIED_READINGS lets deliveries carry unverified readings (docs/rocksuite-unverified-readings.md). Every
 * reader must accept `record.verification` first: RockDB's relay and catalog, Rockdev's replica, offline vaults and
 * editor, and Rockingest's assembler bundle. Rockdev web must have been live a few days, for saved offline vaults.
 * Off, a delivery that marks anything is refused (422 unverified_readings_disabled): the producer keeps holding it. */
export function unverifiedReadingsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_UNVERIFIED_READINGS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_UNVERIFIED_READINGS must be off, or on:readers-checked:<who/when> after the readers check');
}
