import {describe,it,expect,vi} from 'vitest';
import {EventEmitter} from 'node:events';
import type {Map as LibreMap} from 'maplibre-gl';
import {installDemandImages} from '../src/map/demand-images.js';
describe('map marker startup work',()=>{
  it('draws only requested known markers, refreshes used artwork, and survives style replacement',()=>{
    const images=new Map(),events=new EventEmitter();
    const map=Object.assign(events,{hasImage:(id:string)=>images.has(id),addImage:vi.fn((id:string,image:unknown)=>images.set(id,image)),updateImage:vi.fn((id:string,image:unknown)=>images.set(id,image))}) as unknown as LibreMap;
    const a=vi.fn(()=>({width:1,height:1,data:new Uint8ClampedArray(4)}) as ImageData),b=vi.fn(a);
    const factories=new Map([['visible',a],['unused',b]]);
    installDemandImages(map,factories);installDemandImages(map,factories);
    expect(a).not.toHaveBeenCalled();expect(b).not.toHaveBeenCalled();expect(events.listenerCount('styleimagemissing')).toBe(1);
    events.emit('styleimagemissing',{id:'visible'});events.emit('styleimagemissing',{id:'visible'});events.emit('styleimagemissing',{id:'unknown'});
    expect(a).toHaveBeenCalledTimes(1);expect(b).not.toHaveBeenCalled();expect(images.size).toBe(1);
    expect(map.addImage).toHaveBeenLastCalledWith('visible',expect.anything(),{pixelRatio:2});
    installDemandImages(map,new Map([['outdoor',b]]),false,1);
    events.emit('styleimagemissing',{id:'outdoor'});
    expect(map.addImage).toHaveBeenLastCalledWith('outdoor',expect.anything(),{pixelRatio:1});
    b.mockClear();a.mockClear();
    // Refreshing marker artwork must not redraw the independent outdoor registry.
    installDemandImages(map,factories,true);expect(a).toHaveBeenCalledTimes(1);expect(b).not.toHaveBeenCalled();
    images.clear();events.emit('styleimagemissing',{id:'visible'});expect(a).toHaveBeenCalledTimes(2);
    events.emit('remove');expect(events.listenerCount('styleimagemissing')).toBe(0);
  });
});
