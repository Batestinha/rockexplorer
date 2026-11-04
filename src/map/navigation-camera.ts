import type {NavigationState} from './navigation-controller.js';
import type {NavigationRequest} from './navigation-types.js';
import {smoothHeading} from './map-location-service.js';

export type NavigationCamera={center:[number,number];zoom:number;bearing:number;pitch:number;padding:{top:number;bottom:number;left:number;right:number}};
/** The map's size and the parts of it that guidance chrome covers. */
export type NavigationViewport={width:number;height:number;topInset?:number|undefined;bottomInset?:number|undefined};
export type NavigationCameraOptions={mode?:NavigationRequest['mode']|undefined;compassHeading?:number|undefined;previousBearing?:number|undefined;currentZoom?:number|undefined};
export const NAVIGATION_PITCH=50;
export const NAVIGATION_ZOOM:Record<NavigationRequest['mode'],number>={walking:18,cycling:17,car:16};
/** Below this speed the course is unreliable, so the compass steers heading-up. */
export const COURSE_SPEED_THRESHOLD=1;
const metresPerPixelAtZero=(latitude:number)=>40075016.686/512*Math.cos(Math.min(85,Math.abs(latitude))*Math.PI/180);

/** The follow camera for one fix. Precise fixes while moving face the route
 * ahead (heading-up, pitched, puck in the lower third). A coarse fix stays
 * north-up and flat and fits its uncertainty, so street-level certainty is
 * never implied. No camera is returned while waiting for a fresh fix. */
export function navigationCamera(state:NavigationState,viewport:NavigationViewport,options:NavigationCameraOptions={}):NavigationCamera|undefined{
  if(!state.follow||!state.position||state.locationStatus==='WAITING'||state.locationStatus===undefined)return undefined;
  const top=viewport.topInset??0,bottom=viewport.bottomInset??0,accuracy=state.horizontalAccuracy??0;
  if(state.locationStatus==='APPROXIMATE'||accuracy>50){
    const radiusPixels=Math.max(48,Math.min(viewport.width,Math.max(96,viewport.height-top-bottom))*.3);
    const zoom=accuracy>50?Math.max(0,Math.min(16,Math.log2(metresPerPixelAtZero(state.position[1])*radiusPixels/accuracy))):Math.max(options.currentZoom??0,16);
    return {center:state.position,zoom,bearing:0,pitch:0,padding:{top,bottom,left:0,right:0}};
  }
  const center=state.snappedPosition??state.position;
  const moving=state.speed===undefined?state.course!==undefined:state.speed>=COURSE_SPEED_THRESHOLD;
  const target=moving&&state.course!==undefined?state.course:options.compassHeading??state.course??options.previousBearing??0;
  const bearing=smoothHeading(options.previousBearing,target,.5);
  // The padded area's centre sits at 70% of the height, so the puck rides in the lower third with the road ahead above it.
  const padTop=Math.min(viewport.height*.7,Math.max(top,viewport.height*.4+bottom));
  return {center,zoom:NAVIGATION_ZOOM[options.mode??'walking'],bearing,pitch:NAVIGATION_PITCH,padding:{top:padTop,bottom,left:0,right:0}};
}
/** How much of the map the guidance banner and bar cover, measured in the map's own frame. */
export function navigationInsets(container:HTMLElement):{topInset:number;bottomInset:number}{
  const frame=container.getBoundingClientRect();let topInset=0,bottomInset=0;
  for(const element of container.ownerDocument.querySelectorAll<HTMLElement>('[data-navigation-inset]')){
    const rect=element.getBoundingClientRect();if(!rect.height||rect.right<frame.left||rect.left>frame.right)continue;
    if(element.dataset.navigationInset==='top')topInset=Math.max(topInset,rect.bottom-frame.top);
    else bottomInset=Math.max(bottomInset,frame.bottom-rect.top);
  }
  return {topInset:Math.max(0,Math.min(frame.height,topInset)),bottomInset:Math.max(0,Math.min(frame.height,bottomInset))};
}
