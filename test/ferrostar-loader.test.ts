import {readFile} from 'node:fs/promises';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {createFerrostarLoader} from '../src/map/ferrostar-loader.js';
afterEach(()=>vi.unstubAllGlobals());
describe('shared Ferrostar loader',()=>{
  it('instantiates the runtime once from the application-resolved asset and retries after a failed load',async()=>{
    const wasm=await readFile(new URL('../node_modules/@stadiamaps/ferrostar/ferrostar_bg.wasm',import.meta.url));
    const fetch=vi.fn(async()=>new Response(null,{status:503}));vi.stubGlobal('fetch',fetch);
    const load=createFerrostarLoader('/assets/ferrostar.wasm');
    await expect(load()).rejects.toThrow('Navigation runtime is unavailable');
    fetch.mockImplementation(async()=>new Response(wasm));
    const core=await load();
    expect(typeof core.RouteAdapter).toBe('function');expect(typeof core.NavigationSession).toBe('function');
    expect(await load()).toBe(core);expect(fetch).toHaveBeenCalledTimes(2);expect(fetch).toHaveBeenLastCalledWith('/assets/ferrostar.wasm');
  });
});
