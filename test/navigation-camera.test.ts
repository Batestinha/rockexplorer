import {describe,expect,it} from 'vitest';
import {COURSE_SPEED_THRESHOLD,NAVIGATION_PITCH,NAVIGATION_ZOOM,navigationCamera,navigationInsets} from '../src/map/navigation-camera.js';
import type {NavigationState} from '../src/map/navigation-controller.js';
const base:NavigationState={phase:'NAVIGATING',pending:false,follow:true,position:[-9.1,38.4],snappedPosition:[-9.1001,38.4001],horizontalAccuracy:5,locationStatus:'TRACKING',course:90,speed:1.4};
const viewport={width:390,height:800,topInset:120,bottomInset:100};
describe('navigation follow camera',()=>{
  it('faces the route ahead, pitched, with the snapped puck in the lower third',()=>{
    const camera=navigationCamera(base,viewport,{mode:'walking',previousBearing:90})!;
    expect(camera.center).toEqual(base.snappedPosition);expect(camera.bearing).toBe(90);expect(camera.pitch).toBe(NAVIGATION_PITCH);expect(camera.zoom).toBe(NAVIGATION_ZOOM.walking);
    // Padded area centre: top + (height - top - bottom) / 2 == 70% of the height.
    expect(camera.padding.top+(viewport.height-camera.padding.top-camera.padding.bottom)/2).toBeCloseTo(viewport.height*.7);
    expect(camera.padding.bottom).toBe(viewport.bottomInset);
    expect(navigationCamera(base,viewport,{mode:'car'})!.zoom).toBe(NAVIGATION_ZOOM.car);
  });
  it('turns towards the course smoothly and uses the compass while standing still',()=>{
    expect(navigationCamera(base,viewport,{previousBearing:0})!.bearing).toBeCloseTo(45);
    const still={...base,speed:COURSE_SPEED_THRESHOLD/2};
    expect(navigationCamera(still,viewport,{compassHeading:200,previousBearing:200})!.bearing).toBe(200);
    expect(navigationCamera(still,viewport,{previousBearing:90})!.bearing).toBe(90);
    expect(navigationCamera({...base,speed:undefined},viewport,{previousBearing:90})!.bearing).toBe(90);
    expect(navigationCamera({...base,course:undefined,speed:undefined},viewport,{previousBearing:30})!.bearing).toBe(30);
  });
  it('keeps a coarse fix north-up, flat and fitted to its uncertainty, and stays put while waiting',()=>{
    const coarse=navigationCamera({...base,horizontalAccuracy:1200,locationStatus:'APPROXIMATE',snappedPosition:undefined},viewport)!;
    expect(coarse.center).toEqual(base.position);expect(coarse.bearing).toBe(0);expect(coarse.pitch).toBe(0);expect(coarse.zoom).toBeGreaterThan(10);expect(coarse.zoom).toBeLessThan(14);
    expect(coarse.padding).toEqual({top:120,bottom:100,left:0,right:0});
    expect(navigationCamera({...base,locationStatus:'WAITING'},viewport)).toBeUndefined();
    expect(navigationCamera({...base,follow:false},viewport)).toBeUndefined();
    expect(navigationCamera({...base,position:undefined},viewport)).toBeUndefined();
  });
  it('measures the banner and bar that overlap the map frame',()=>{
    const rect=(top:number,bottom:number,left=0,right=390)=>({top,bottom,left,right,height:bottom-top,width:right-left,x:left,y:top,toJSON:()=>({})}) as DOMRect;
    const elements=[{dataset:{navigationInset:'top'},getBoundingClientRect:()=>rect(60,180)},{dataset:{navigationInset:'bottom'},getBoundingClientRect:()=>rect(700,790)},
      {dataset:{navigationInset:'bottom'},getBoundingClientRect:()=>rect(700,790,1000,1300)}];
    const container={getBoundingClientRect:()=>rect(50,850),ownerDocument:{querySelectorAll:()=>elements}} as unknown as HTMLElement;
    expect(navigationInsets(container)).toEqual({topInset:130,bottomInset:150});
  });
});
