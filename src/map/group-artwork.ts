import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE,OPPORTUNITY_COLOR,markerGeometry} from './place-artwork.js';
import {MARKER_FAMILIES,groupComposition,type MarkerFamily} from './marker-collapse.js';
import type {MapNodeV1} from './hierarchy.js';
import {type DisciplineMix,drawDisciplineRing,mixKey,parseMixKey,sumMixes,type Discipline} from './discipline-mix.js';
import {containerMarkerImage,type ContainerKind} from './presentation-registry.js';

const PREFIX='rockexplorer-group:';
/**
 * One sprite per group look: how many places it counts, how many opportunities ride in its chip, and its discipline
 * ring (user, 2026-11-12: bouldering, sport and trad by share, for every group, gyms included). Without the places'
 * mixes the ring is left out rather than guessed.
 */
export function groupImageId(node:MapNodeV1,mixes?:ReadonlyMap<string,DisciplineMix>):string{
  const {places,opportunities}=groupCounts(node.immediateMemberCount,groupComposition(node));
  const counted=node.children.filter(child=>(child.family??'PLACE')!=='CANDIDATE').map(child=>child.placeId);
  return `${PREFIX}${places}:${opportunities}:${mixes?mixKey(sumMixes(counted,mixes)):'none'}`;
}
/** The image for a group or container sprite id, or undefined when the id is neither. */
export function groupImageFactory(id:string):(()=>ImageData)|undefined{
  const group=new RegExp(`^${PREFIX}(\\d+):(\\d+):([a-z0-9]+)$`,'u').exec(id);
  if(group){const steps=parseMixKey(group[3]!);return steps?()=>groupMarkerImage(Number(group[1]),Number(group[2]),steps):undefined;}
  const container=new RegExp(`^${CONTAINER_PREFIX}(REGION|AREA|SECTOR|PLACE):([A-Z_]+):([a-z0-9]+)$`,'u').exec(id);
  if(container){const steps=parseMixKey(container[3]!);return steps?()=>containerMarkerImage(container[1] as ContainerKind,container[2] as never,steps):undefined;}
  return undefined;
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
/** Ring geometry shared by groups and containers, in the 40-unit box. */
export const disciplineRing={radius:13.6,width:3.4} as const;
/** A count on a white disc ringed by its discipline mix, centred on the group's point like every place marker. A group
 * of opportunities only is an amber disc. */
export function groupMarkerImage(places:number,opportunities:number,steps:Readonly<Record<Discipline,number>>):ImageData{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw map groups');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy}=markerGeometry.centre,r=markerGeometry.disc.r;
  context.textAlign='center';context.textBaseline='middle';
  if(!places){
    const label=compactCount(opportunities),radius=r*0.82;
    context.beginPath();context.arc(cx,cy,radius,0,Math.PI*2);context.fillStyle=OPPORTUNITY_COLOR;context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=1.8;context.stroke();
    context.fillStyle='#3a2400';context.font=`bold ${label.length>3?8:label.length>2?10:11}px sans-serif`;context.fillText(label,cx,cy+0.6,radius*2-3);
    return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
  }
  context.save();context.shadowColor='rgba(16,42,67,.4)';context.shadowBlur=2;context.shadowOffsetY=.8;
  context.beginPath();context.arc(cx,cy,r+0.6,0,Math.PI*2);context.fillStyle='#ffffff';context.fill();context.restore();
  drawDisciplineRing(context,cx,cy,disciplineRing.radius,disciplineRing.width,steps);
  context.beginPath();context.arc(cx,cy,r+0.4,0,Math.PI*2);context.strokeStyle='rgba(31,45,36,.55)';context.lineWidth=0.5;context.stroke();
  const label=places>999?'999+':String(places);
  context.fillStyle='#16241b';context.font=`bold ${label.length>3?8:label.length>2?10:12}px sans-serif`;
  context.fillText(label,cx,cy+0.6,(disciplineRing.radius-disciplineRing.width/2)*2-2);
  if(opportunities){
    const chip=compactCount(opportunities),width=Math.max(11,chip.length*5+5),height=9,x=cx+r-width+4,y=cy+r-height+3;
    context.beginPath();context.roundRect(x,y,width,height,height/2);context.fillStyle=OPPORTUNITY_COLOR;context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=1.2;context.stroke();
    context.fillStyle='#3a2400';context.font='bold 7px sans-serif';context.fillText(chip,x+width/2,y+height/2+0.4,width-2);
  }
  return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}

const CONTAINER_PREFIX='rockexplorer-container:';
/** A region, area or sector marker: its letter, lifecycle badge and the discipline ring of what it holds. */
export function containerImageId(kind:ContainerKind,lifecycle:string,mix:DisciplineMix|undefined):string{
  return `${CONTAINER_PREFIX}${kind}:${lifecycle}:${mix?mixKey(mix):'none'}`;
}
