/** CLIMBING_ROUTE_STUBS (core 2.11.0, rules 7; user 2026-11-21, Altos Picos): a route request that opts in (`stubs: true`)
 * is answered over as much of the walk as the network allows, the off-network remainder as stubs. Readers before 2.11.0
 * draw a stub inside a ROUTED segment as a plain connector, not "Não verificado", so the owner answers stubs only once
 * every reader runs 2.11.0. Off, an opted-in request gets today's answer (no stubs), which every producer can use. */
export function routeStubsEnabled(env:NodeJS.ProcessEnv):boolean{
  const value=env.CLIMBING_ROUTE_STUBS??'off';
  if(value==='off')return false;
  if(/^on:readers-checked:[A-Za-z0-9._:@-]{1,120}$/u.test(value))return true;
  throw Error('CLIMBING_ROUTE_STUBS must be off, or on:readers-checked:<who/when> after the readers check');
}
let enabled=false;
/** Read the flag once per process (API and operator alike), before any evidence is issued. */
export function applyRouteStubs(env:NodeJS.ProcessEnv):boolean{enabled=routeStubsEnabled(env);return enabled;}
export const routeStubsAllowed=()=>enabled;
