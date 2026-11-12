import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE,markerGeometry} from './place-artwork.js';
import {MARKER_FAMILIES,MARKER_FAMILY_COLORS,groupComposition,type MarkerFamily} from './marker-collapse.js';
import {gymGroupImageId,gymGroupMarkerImage} from './gym-group-artwork.js';
import {isGymGroup,type MapNodeV1} from './hierarchy.js';

const PREFIX='rockexplorer-group:';
/** One sprite per count and family mix. A gyms-only group keeps the hold mosaic. */
export function groupImageId(node:MapNodeV1):string{
  if(isGymGroup(node))return gymGroupImageId(node.immediateMemberCount);
  const composition=groupComposition(node);
  return `${PREFIX}${node.immediateMemberCount}:${MARKER_FAMILIES.map(family=>composition[family]).join('-')}`;
}
/** The image for a group sprite id, or undefined when the id is not a group's. */
export function groupImageFactory(id:string):(()=>ImageData)|undefined{
  const gym=/^rockexplorer-gym-group:(\d+)$/u.exec(id);
  if(gym)return ()=>gymGroupMarkerImage(Number(gym[1]));
  const match=new RegExp(`^${PREFIX}(\\d+):(\\d+)-(\\d+)-(\\d+)-(\\d+)$`,'u').exec(id);
  if(!match)return undefined;
  const composition=Object.fromEntries(MARKER_FAMILIES.map((family,i)=>[family,Number(match[i+2])])) as Record<MarkerFamily,number>;
  return ()=>groupMarkerImage(Number(match[1]),composition);
}
/** A count on a white disc, ringed by its members' families in fixed order (green places, teal gyms,
 * orange discovery), on the same plate as every place marker so groups and places line up. */
export function groupMarkerImage(count:number,composition:Readonly<Record<MarkerFamily,number>>):ImageData{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw map groups');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy,r}=markerGeometry.plate,ring=3.2,total=MARKER_FAMILIES.reduce((sum,f)=>sum+composition[f],0)||1;
  context.beginPath();context.arc(cx,cy,r-0.5,0,Math.PI*2);context.fillStyle='#ffffff';context.fill();
  let start=-Math.PI/2;
  for(const family of MARKER_FAMILIES){
    const share=composition[family]/total;if(!share)continue;
    const end=start+share*Math.PI*2;
    context.beginPath();context.arc(cx,cy,r-ring/2-0.5,start,end);
    context.strokeStyle=MARKER_FAMILY_COLORS[family];context.lineWidth=ring;context.stroke();start=end;
  }
  context.beginPath();context.arc(cx,cy,r-0.25,0,Math.PI*2);context.strokeStyle='#1f2d24';context.lineWidth=0.5;context.stroke();
  const label=count>999?'999+':String(count);
  context.fillStyle='#16241b';context.font=`bold ${label.length>3?8:label.length>2?10:12}px sans-serif`;
  context.textAlign='center';context.textBaseline='middle';context.fillText(label,cx,cy+0.6,(r-ring)*2-2);
  return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}
