import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE,OPPORTUNITY_COLOR,markerGeometry} from './place-artwork.js';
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
/** Group counts read at a glance: up to 999, then thousands. */
export function compactCount(count:number):string{
  return count<1000?String(count):count<10_000?`${(Math.floor(count/100)/10).toFixed(1).replace(/\.0$/u,'')}k`:count<1_000_000?`${Math.floor(count/1000)}k`:'1M+';
}
/** What a group marker shows (user, 2026-11-12): the number counts real places, gyms and search areas; opportunities
 * never enter it and show as an amber chip instead, so a few sectors are not buried under hundreds of suggestions. */
export function groupCounts(count:number,composition:Readonly<Record<MarkerFamily,number>>){
  const total=MARKER_FAMILIES.reduce((sum,family)=>sum+composition[family],0);
  const opportunities=composition.CANDIDATE;
  return {places:total?total-opportunities:count,opportunities:total?opportunities:0};
}
/** A count on a white disc, ringed by its members' families in fixed order (green places, teal gyms, slate search
 * areas), centred on the group's point like every place marker. A group of opportunities only is an amber disc. */
export function groupMarkerImage(count:number,composition:Readonly<Record<MarkerFamily,number>>):ImageData{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw map groups');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy}=markerGeometry.centre,r=markerGeometry.disc.r,ring=3.2,{places,opportunities}=groupCounts(count,composition);
  context.textAlign='center';context.textBaseline='middle';
  if(!places){
    const label=compactCount(opportunities),radius=r*0.82;
    context.beginPath();context.arc(cx,cy,radius,0,Math.PI*2);context.fillStyle=OPPORTUNITY_COLOR;context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=1.8;context.stroke();
    context.fillStyle='#3a2400';context.font=`bold ${label.length>3?8:label.length>2?10:11}px sans-serif`;context.fillText(label,cx,cy+0.6,radius*2-3);
    return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
  }
  context.beginPath();context.arc(cx,cy,r-0.5,0,Math.PI*2);context.fillStyle='#ffffff';context.fill();
  let start=-Math.PI/2;
  for(const family of MARKER_FAMILIES){
    if(family==='CANDIDATE')continue;
    const share=composition[family]/places;if(!share)continue;
    const end=start+share*Math.PI*2;
    context.beginPath();context.arc(cx,cy,r-ring/2-0.5,start,end);
    context.strokeStyle=MARKER_FAMILY_COLORS[family];context.lineWidth=ring;context.stroke();start=end;
  }
  context.beginPath();context.arc(cx,cy,r-0.25,0,Math.PI*2);context.strokeStyle='#1f2d24';context.lineWidth=0.5;context.stroke();
  const label=places>999?'999+':String(places);
  context.fillStyle='#16241b';context.font=`bold ${label.length>3?8:label.length>2?10:12}px sans-serif`;
  context.fillText(label,cx,cy+0.6,(r-ring)*2-2);
  if(opportunities){
    const chip=compactCount(opportunities),width=Math.max(11,chip.length*5+5),height=9,x=cx+r-width+4,y=cy+r-height+3;
    context.beginPath();context.roundRect(x,y,width,height,height/2);context.fillStyle=OPPORTUNITY_COLOR;context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=1.2;context.stroke();
    context.fillStyle='#3a2400';context.font='bold 7px sans-serif';context.fillText(chip,x+width/2,y+height/2+0.4,width-2);
  }
  return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}
