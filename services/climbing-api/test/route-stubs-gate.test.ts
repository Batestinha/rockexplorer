import {describe,it,expect,afterEach} from 'vitest';
import {applyRouteStubs,routeStubsAllowed,routeStubsEnabled} from '../src/route-stubs-gate.js';
import {routeStubsAcceptable,ROUTE_STUB_MAX_METRES} from '../../../src/climbing/approach-evidence.js';

// 2.11.0 (rules 7; user 2026-11-21, Altos Picos): route stubs are answered only once every reader draws them as unverified.
describe('the route stubs gate',()=>{
  afterEach(()=>{applyRouteStubs({});});
  it('stays off until the readers are checked',()=>{
    expect(routeStubsEnabled({})).toBe(false);expect(routeStubsEnabled({CLIMBING_ROUTE_STUBS:'off'})).toBe(false);
    expect(()=>routeStubsEnabled({CLIMBING_ROUTE_STUBS:'on'})).toThrow(/readers-checked/u);
    expect(applyRouteStubs({CLIMBING_ROUTE_STUBS:'on:readers-checked:e7@2026-11-22T10:00Z'})).toBe(true);expect(routeStubsAllowed()).toBe(true);
    applyRouteStubs({});expect(routeStubsAllowed()).toBe(false);
  });
});
describe('which route with stubs replaces the straight connector',()=>{
  it('takes Altos Picos: 368 m of mapped path and an 88 m stub over a 388 m straight line',()=>{
    expect(routeStubsAcceptable({straightMetres:388,stubs:{from:0,to:88},routeMetres:368+5+88})).toBe(true);
  });
  it('refuses a network that does not carry the walk, an absurd snap, and another valley\'s path',()=>{
    // Baía Assentiz's 73 m piece: its ends ~35 m either side of a way that crosses it.
    expect(routeStubsAcceptable({straightMetres:73,stubs:{from:35,to:35},routeMetres:74})).toBe(false);
    expect(routeStubsAcceptable({straightMetres:2000,stubs:{from:0,to:ROUTE_STUB_MAX_METRES+1},routeMetres:2100})).toBe(false);
    expect(routeStubsAcceptable({straightMetres:300,stubs:{from:0,to:40},routeMetres:2*300+200+1})).toBe(false);
  });
});
