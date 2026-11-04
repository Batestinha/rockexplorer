import {describe,expect,it,vi} from 'vitest';
import type {Map} from 'maplibre-gl';
import {applyNavigationMap,followNavigationMap,loadPuckImage,overviewNavigationMap} from '../src/map/navigation-map.js';
import {NAVIGATION_PITCH,NAVIGATION_ZOOM} from '../src/map/navigation-camera.js';
import type {NavigationState} from '../src/map/navigation-controller.js';
const state:NavigationState={phase:'NAVIGATING',pending:false,follow:true,position:[-9.1,38.4],horizontalAccuracy:1200,locationStatus:'APPROXIMATE'};
const container=()=>({clientWidth:390,clientHeight:784,getBoundingClientRect:()=>({top:0,bottom:784,left:0,right:390,height:784,width:390}),ownerDocument:{querySelectorAll:()=>[]}});
function fakeMap(maxPitch=60){
  const easeTo=vi.fn(),fitBounds=vi.fn();let data:GeoJSON.FeatureCollection|undefined;const layers:unknown[][]=[],images=new Set<string>();
  const source={setData:(next:GeoJSON.FeatureCollection)=>{data=next;}};
  const map={easeTo,fitBounds,getZoom:()=>17,getBearing:()=>0,getMaxPitch:()=>maxPitch,getContainer:container,getStyle:()=>({}),
    getSource:()=>data?source:undefined,getLayer:(id:string)=>layers.some(l=>(l[0] as {id:string}).id===id)||['rockdev-places'].includes(id),
    addSource:(_id:string,value:{data:GeoJSON.FeatureCollection})=>{data=value.data;},addLayer:(...args:unknown[])=>layers.push(args),
    hasImage:(id:string)=>images.has(id),addImage:(id:string)=>images.add(id)} as unknown as Map;
  return {map,easeTo,fitBounds,layers,get data(){return data;}};
}
class FakeImage{onload:(()=>void)|null=null;onerror:(()=>void)|null=null;set src(_value:string){queueMicrotask(()=>this.onload?.());}}
vi.stubGlobal('Image',FakeImage);
describe('navigation map',()=>{
  it('fits a coarse fix north-up and flat, then follows a precise fix heading-up and pitched within the map limit',()=>{
    const {map,easeTo}=fakeMap(60);
    followNavigationMap(map,state,{mode:'walking'});
    const coarse=easeTo.mock.calls[0]![0];expect(coarse.center).toEqual(state.position);expect(coarse.zoom).toBeGreaterThan(10);expect(coarse.zoom).toBeLessThan(14);expect(coarse.pitch).toBe(0);expect(coarse.bearing).toBe(0);
    followNavigationMap(map,{...state,snappedPosition:[-9.11,38.41],position:[-9.1101,38.41],horizontalAccuracy:5,locationStatus:'TRACKING',course:90,speed:1.5},{mode:'walking'});
    expect(easeTo.mock.calls[1]![0]).toMatchObject({center:[-9.11,38.41],zoom:NAVIGATION_ZOOM.walking,bearing:45,pitch:NAVIGATION_PITCH});
    const flat=fakeMap(0);followNavigationMap(flat.map,{...state,snappedPosition:[-9.11,38.41],horizontalAccuracy:5,locationStatus:'TRACKING',course:90,speed:1.5});
    expect(flat.easeTo.mock.calls[0]![0].pitch).toBe(0);
    followNavigationMap(map,{...state,follow:false});followNavigationMap(map,{...state,position:undefined});followNavigationMap(map,{...state,locationStatus:'WAITING'});
    expect(easeTo).toHaveBeenCalledTimes(2);
  });
  it('draws the route and, while tracking, the snapped puck with its course',async()=>{
    const fake=fakeMap(),{map,layers}=fake;
    const route={geometry:[{lng:-9.1,lat:38.4},{lng:-9.11,lat:38.41}],bbox:{sw:{lng:-9.11,lat:38.4},ne:{lng:-9.1,lat:38.41}}} as unknown as NonNullable<NavigationState['route']>;
    applyNavigationMap(map,{...state,route});
    expect(fake.data!.features.map(f=>f.properties!.kind)).toEqual(['route']);
    expect(layers.map(layer=>(layer[0] as {id:string}).id)).toEqual(['rockdev-navigation-casing','rockdev-navigation-route']);
    applyNavigationMap(map,{...state,route,snappedPosition:[-9.105,38.405],course:270,horizontalAccuracy:5,locationStatus:'TRACKING'});
    await new Promise(r=>setTimeout(r,0));
    expect(fake.data!.features.map(f=>f.properties!.kind)).toEqual(['route','puck']);
    await expect(loadPuckImage('data:image/svg+xml,x',()=>new FakeImage() as unknown as HTMLImageElement)).resolves.toBeInstanceOf(FakeImage);expect(fake.data!.features[1]!.properties!.course).toBe(270);
    expect(layers.map(layer=>(layer[0] as {id:string}).id)).toContain('rockdev-navigation-puck');
    applyNavigationMap(map,{phase:'IDLE',pending:false,follow:false});expect(fake.data!.features).toEqual([]);
    overviewNavigationMap(map,{...state,route});expect(fake.fitBounds).toHaveBeenCalledWith([[-9.11,38.4],[-9.1,38.41]],expect.objectContaining({bearing:0,pitch:0}));
  });
});
