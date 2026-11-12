import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE,markerGeometry,placeMarkerImage} from './place-artwork.js';
import {protectionGearBackground,protectionGearGeometry} from './protection-gear.js';

export const gymGroupImageId=(count:number)=>`rockexplorer-gym-group:${count}`;
/** A compact count, aligned with the lifecycle badge at the opposite corner. */
export const gymCountBadgeGeometry={cx:protectionGearGeometry.cx,cy:markerGeometry.badge.cy,
  width:markerGeometry.badge.r*2+2,height:markerGeometry.badge.r*2+2} as const;
/** The unbadged gym artwork, with an exact count and room for extra digits. */
export function gymGroupMarkerImage(count:number):ImageData {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw gym groups');
  context.putImageData(placeMarkerImage('CLIMBING_FACILITY'),0,0);
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy,height}=gymCountBadgeGeometry,label=String(count);
  const width=gymCountBadgeGeometry.width+Math.min(8,Math.max(0,label.length-2)*4);
  context.beginPath();context.roundRect(cx-width/2+.4,cy-height/2+.4,width-.8,height-.8,(height-.8)/2);
  context.fillStyle=protectionGearBackground;context.fill();context.strokeStyle='#263443';context.lineWidth=.8;context.stroke();
  context.fillStyle='#102a43';context.font=`bold ${label.length>3?8:label.length>2?9:10}px sans-serif`;
  context.textAlign='center';context.textBaseline='middle';context.fillText(label,cx,cy+.6,width-3);
  return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}
