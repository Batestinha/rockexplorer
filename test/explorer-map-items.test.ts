import {describe,expect,it,vi} from 'vitest';
import {loadExplorerMapItems} from '../src/useExplorerMapItems.js';
const messages={partial:'Zoom in or narrow the filters to show every result on the map.',unavailable:'Map places are unavailable. You can still browse the list.'};
describe('map items',()=>{
  it('keeps every item and reports when the page could not hold them all',async()=>{
    const signal=new AbortController().signal;
    await expect(loadExplorerMapItems(async()=>({items:[1,2,3],total:3}),signal,messages)).resolves.toEqual({items:[1,2,3],notice:''});
    await expect(loadExplorerMapItems(async()=>({items:[1,2],total:5000}),signal,messages)).resolves.toEqual({items:[1,2],notice:messages.partial});
    await expect(loadExplorerMapItems(async()=>{throw new TypeError('offline');},signal,messages)).resolves.toEqual({items:[],notice:messages.unavailable});
  });
  it('drops a load that was cancelled, and gives the loader no search text',async()=>{
    const controller=new AbortController(),load=vi.fn(async({signal}:{signal:AbortSignal})=>{controller.abort();signal.throwIfAborted();return {items:[1],total:1};});
    await expect(loadExplorerMapItems(load,controller.signal,messages)).resolves.toBeUndefined();
    expect(Object.keys(load.mock.calls[0]![0])).toEqual(['signal']);
  });
});
