import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE,placeMarkerImage} from './place-artwork.js';
import {protectionGearBackground,protectionGearGeometry} from './protection-gear.js';

export const gymGroupImageId=(count:number)=>`rockexplorer-gym-group:${count}`;
/** The unbadged gym artwork, with an exact count in the gear badge's place. */
export function gymGroupMarkerImage(count:number):ImageData {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw gym groups');
  context.putImageData(placeMarkerImage('CLIMBING_FACILITY'),0,0);
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy,width,height}=protectionGearGeometry;
  context.beginPath();context.roundRect(cx-width/2+.4,cy-height/2+.4,width-.8,height-.8,9.4);
  context.fillStyle=protectionGearBackground;context.fill();context.strokeStyle='#263443';context.lineWidth=.8;context.stroke();
  const label=String(count);context.fillStyle='#102a43';context.font=`bold ${label.length>3?8:label.length>2?10:12}px sans-serif`;
  context.textAlign='center';context.textBaseline='middle';context.fillText(label,cx,cy+.6,width-3);
  return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}
