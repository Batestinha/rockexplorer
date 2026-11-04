import {afterEach,describe,expect,it,vi} from 'vitest';
vi.mock('../src/map/offline-navigation.js',async original=>({...await original<object>(),offlineNavigationRoute:vi.fn()}));
import {offlineNavigationRoute,type NavigationDataset} from '../src/map/offline-navigation.js';
import {RouteBoundError,RouteTransportError,boundedRouteBytes,createNavigationProvider,type NavigationStore} from '../src/map/navigation-provider.js';
import type {NavigationRequest} from '../src/map/navigation-types.js';

const request:NavigationRequest={origin:[-9.1,38.4],destination:[-9.09,38.41],mode:'walking',language:'pt-PT'};
const dataset={coverage:{west:-10,south:38,east:-9,north:39},assets:[]} as unknown as NavigationDataset;
const online=new Uint8Array([1]),saved=new Uint8Array([2]);
const store=():NavigationStore&{areas:ReturnType<typeof vi.fn>;verify:ReturnType<typeof vi.fn>}=>({
  areas:vi.fn(async()=>[{id:'11111111-1111-4111-8111-111111111111',dataset}]),verify:vi.fn(async()=>{}),createWorker:()=>({} as Worker)});
afterEach(()=>vi.resetAllMocks());

describe('shared routing policy',()=>{
  it('answers from the application API while online and leaves saved data alone',async()=>{
    const offline=store(),requestRoute=vi.fn(async()=>online);
    await expect(createNavigationProvider({online:()=>true,requestRoute,offline}).route(request,new AbortController().signal)).resolves.toBe(online);
    expect(offline.areas).not.toHaveBeenCalled();expect(offlineNavigationRoute).not.toHaveBeenCalled();
    expect(requestRoute.mock.calls[0]![1]).toBeInstanceOf(AbortSignal);
  });
  it.each([
    [401,'Sign in again to calculate a route.'],
    [403,'You do not have permission to calculate routes.'],
    [422,'No route is available. Check the selected points and travel mode.'],
    [400,'Route calculation failed. Please try again.'],
    [404,'Route calculation failed. Please try again.'],
    [415,'Route calculation failed. Please try again.'],
  ])('reports HTTP %i as a final answer without starting offline work',async(status,message)=>{
    const offline=store();
    await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>{throw new RouteTransportError(status);},offline}).route(request,new AbortController().signal)).rejects.toThrow(message);
    expect(offline.areas).not.toHaveBeenCalled();
  });
  it('uses verified saved data after transport failures even while the browser reports being online',async()=>{
    vi.mocked(offlineNavigationRoute).mockResolvedValue(saved);
    for(const failure of [new TypeError('network failed'),...[408,429,502,503,504].map(status=>new RouteTransportError(status))]){
      const offline=store();
      await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>{throw failure;},offline}).route(request,new AbortController().signal)).resolves.toBe(saved);
      expect(offline.verify).toHaveBeenCalledOnce();
    }
    expect(offlineNavigationRoute).toHaveBeenCalledTimes(6);
  });
  it('explains a transport failure when no saved area covers both points',async()=>{
    const offline=store();offline.areas.mockResolvedValue([{id:'11111111-1111-4111-8111-111111111111',dataset:{...dataset,coverage:{west:0,south:0,east:1,north:1}}}]);
    await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>{throw new RouteTransportError(503);},offline}).route(request,new AbortController().signal)).rejects.toThrow(/not downloaded/);
    await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>{throw new RouteTransportError(503);}}).route(request,new AbortController().signal)).rejects.toThrow(/not downloaded/);
    expect(offlineNavigationRoute).not.toHaveBeenCalled();
  });
  it('goes straight to saved data while offline and asks for a download when none covers the route',async()=>{
    vi.mocked(offlineNavigationRoute).mockResolvedValue(saved);
    const offline=store(),requestRoute=vi.fn();
    await expect(createNavigationProvider({online:()=>false,requestRoute,offline}).route(request,new AbortController().signal)).resolves.toBe(saved);
    expect(requestRoute).not.toHaveBeenCalled();
    await expect(createNavigationProvider({online:()=>false,requestRoute}).route(request,new AbortController().signal)).rejects.toThrow(/Download navigation data/);
    await expect(createNavigationProvider({online:()=>false,requestRoute,offline}).route({...request,destination:[0,0]},new AbortController().signal)).rejects.toThrow(/Download navigation data/);
  });
  it('does not hide a damaged download or an oversized answer behind a fallback',async()=>{
    const offline=store();offline.verify.mockRejectedValue(Error('Navigation data is damaged; download this area again'));
    await expect(createNavigationProvider({online:()=>false,requestRoute:vi.fn(),offline}).route(request,new AbortController().signal)).rejects.toThrow('damaged');
    expect(offlineNavigationRoute).not.toHaveBeenCalled();
    await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>{throw new RouteBoundError();},offline:store()}).route(request,new AbortController().signal)).rejects.toThrow(/bound/);
    await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>new Uint8Array(4*1024**2+1),offline:store()}).route(request,new AbortController().signal)).rejects.toThrow(/bound/);
    expect(offlineNavigationRoute).not.toHaveBeenCalled();
  });
  it('never starts offline work after cancellation, and stop() abandons the active route',async()=>{
    const controller=new AbortController(),offline=store();
    await expect(createNavigationProvider({online:()=>true,requestRoute:async()=>{controller.abort();throw new TypeError('network aborted');},offline}).route(request,controller.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(offline.areas).not.toHaveBeenCalled();
    const provider=createNavigationProvider({online:()=>true,requestRoute:(_request,signal)=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason))),offline});
    const pending=provider.route(request,new AbortController().signal);provider.stop();
    await expect(pending).rejects.toMatchObject({name:'AbortError'});
  });
});
describe('bounded route responses',()=>{
  it('bounds streamed responses without trusting content-length',async()=>{
    await expect(boundedRouteBytes(new Response(new Uint8Array(4*1024**2+1)))).rejects.toBeInstanceOf(RouteBoundError);
    expect(new TextDecoder().decode(await boundedRouteBytes(new Response('{}')))).toBe('{}');
    await expect(boundedRouteBytes(new Response(null))).rejects.toThrow(/no response/);
  });
});
