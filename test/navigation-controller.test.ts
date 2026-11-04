import {readFile} from 'node:fs/promises';
import {afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import * as core from '@stadiamaps/ferrostar/ferrostar_bg.js';
import {NavigationController,type NavigationProvider} from '../src/map/navigation-controller.js';
let bytes:Uint8Array;
beforeAll(async()=>{
  const {instance}=await WebAssembly.instantiate(await readFile(new URL('../node_modules/@stadiamaps/ferrostar/ferrostar_bg.wasm',import.meta.url)),{'./ferrostar_bg.js':core});
  core.__wbg_set_wasm(instance.exports);(instance.exports.__wbindgen_start as ()=>void)();
  bytes=new Uint8Array(await readFile(new URL('./fixtures/navigation/valhalla-osrm-arrabida.json',import.meta.url)));
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
const request={origin:[-8.99,38.488] as [number,number],destination:[-8.977,38.48] as [number,number],mode:'walking' as const,language:'pt-PT' as const};
function controllerWith(provider:NavigationProvider=({route:async()=>bytes,stop:vi.fn()})){
  vi.stubGlobal('document',{visibilityState:'visible',addEventListener:vi.fn(),removeEventListener:vi.fn()});
  let callback:PositionCallback|undefined;
  const geo={watchPosition:vi.fn((fn:PositionCallback)=>{callback=fn;return 1;}),clearWatch:vi.fn()} as unknown as Geolocation;
  const controller=new NavigationController(provider,()=>{},geo,async()=>core);
  const fix=(point:{lng:number;lat:number},extra:Partial<GeolocationCoordinates>={})=>callback!({coords:{longitude:point.lng,latitude:point.lat,accuracy:5,heading:null,speed:null,...extra},timestamp:Date.now()} as GeolocationPosition);
  return {controller,fix};
}
describe('guidance state for the turn-by-turn view',()=>{
  it('exposes the snapped position, the course along the route and the maneuver after the next one',async()=>{
    const {controller,fix}=controllerWith();
    await controller.preview(request);expect(controller.state.phase).toBe('PREVIEW');
    const geometry=controller.state.route!.geometry,steps=controller.state.route!.steps;
    controller.start(true);expect(controller.state.voice).toBe(true);
    // A fix a few metres beside the road is snapped onto it and gets the road's direction.
    const p=geometry[5]!;fix({lng:p.lng+.00003,lat:p.lat},{speed:1.4});
    expect(controller.state.locationStatus).toBe('TRACKING');
    expect(controller.state.snappedPosition![0]).toBeCloseTo(p.lng,3);expect(controller.state.snappedPosition![1]).toBeCloseTo(p.lat,3);
    expect(controller.state.course).toBeGreaterThanOrEqual(0);expect(controller.state.course).toBeLessThan(360);expect(controller.state.speed).toBe(1.4);
    expect(controller.state.maneuver?.text).toBe(steps[0]!.visualInstructions[0]!.primaryContent.text);
    expect(controller.state.then?.text).toBe(steps[1]!.visualInstructions[0]!.primaryContent.text);
    // A coarse fix keeps the raw position but drops the snapped one, so the puck does not pretend.
    fix(p,{accuracy:300});expect(controller.state.locationStatus).toBe('APPROXIMATE');expect(controller.state.snappedPosition).toBeUndefined();expect(controller.state.position).toEqual([p.lng,p.lat]);
    controller.overview();expect(controller.state.follow).toBe(false);expect(controller.state.overview).toBe(1);
    controller.follow(true);controller.overview();expect(controller.state.overview).toBe(2);
    controller.setVoice(false);expect(controller.state.voice).toBe(false);
    controller.stop();expect(controller.state).toEqual({phase:'IDLE',pending:false,follow:false});
  });
  it('arrives after walking the whole route and reports the arrival maneuver',async()=>{
    const {controller,fix}=controllerWith();
    await controller.preview(request);controller.start();
    const geometry=controller.state.route!.geometry;
    for(const p of [...geometry,...Array(10).fill(geometry.at(-1))])fix(p,{speed:1.4});
    expect(controller.state.phase).toBe('ARRIVED');expect(controller.state.instruction).toBe('You have arrived');
  });
});
