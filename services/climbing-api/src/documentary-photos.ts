/** Older strict record readers must be upgraded before the owner admits this media role. */
export function documentaryPhotosEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_DOCUMENTARY_PHOTOS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_DOCUMENTARY_PHOTOS must be off, or on:readers-checked:<who/when> after the readers check');
}
