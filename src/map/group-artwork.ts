import {hasDiscArtwork,rockFace} from './rock-art.js';
import {leadPalette,wallLayers} from './pictograms.js';
import {paintMix,withMix} from './mix-ring.js';
import {markerDetail,type MarkerDetail} from './marker-sizes.js';
import {mapMarkerKinds,markerImage,type MapMarkerKey} from './presentation-registry.js';
import type {PlaceLifecycle} from './vocabulary.js';
import {isGymGroup} from './hierarchy.js';
import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE,OPPORTUNITY_COLOR,SEARCH_LENS_COLOR,markerGeometry} from './place-artwork.js';
import {MARKER_FAMILIES,groupComposition,type MarkerFamily} from './marker-collapse.js';
import type {MapNodeV1} from './hierarchy.js';
import {type DisciplineMix,drawDisciplineRing,mixTotal,mixKey,parseMixKey,sumMixes,type Discipline} from './discipline-mix.js';
import {containerMarkerImage,type ContainerKind} from './presentation-registry.js';

// Normalize legacy keys before caching a physical place sprite.
const placeFaces:Partial<Record<MapMarkerKey,MapMarkerKey>>={
  SPORT_ROUTE:'CLIFF',TRAD_ROUTE:'CLIFF',MIXED_ROUTE:'CLIFF',
  GYM_BOULDERING:'CLIMBING_FACILITY',GYM_ROPED:'CLIMBING_FACILITY',GYM_MIXED:'CLIMBING_FACILITY',
};
export function detailedImageId(kind:MapMarkerKey,lifecycle:string,zoom:number,selected:boolean,mix?:DisciplineMix){
  const key=mix?mixKey(mix):'none';
  const face=placeFaces[kind]??kind;
  return `rock-art:${face}:${lifecycle}:${markerDetail(zoom,selected)}:${key}`;
}

const PREFIX='rockexplorer-group:';
/**
 * One sprite per group look: how many places it counts, how many opportunities ride in its chip, and its discipline
 * ring (user, 2026-11-12: bouldering, sport and trad by share, for every group, gyms included). Without the places'
 * mixes the ring is left out rather than guessed.
 */
export function groupImageId(node:MapNodeV1,mixes?:ReadonlyMap<string,DisciplineMix>):string{
  const {places,opportunities}=groupCounts(node.immediateMemberCount,groupComposition(node));
  const counted=node.children.filter(child=>(child.family??'PLACE')!=='CANDIDATE').map(child=>child.placeId);
  return `${PREFIX}${isGymGroup(node)?'gym:':''}${places}:${opportunities}:${mixes?mixKey(sumMixes(counted,mixes)):'none'}`;
}
/** The image for a group or container sprite id, or undefined when the id is neither. */
export function groupImageFactory(id:string):(()=>ImageData)|undefined{
  const discovery=parseDiscoveryGroupImageId(id);
  if(discovery)return()=>discoveryGroupImage(discovery.family,discovery.label,discovery.selected);
  const decorated=/^rock-art:([A-Z_]+):(DEVELOPMENT_STARTED|DEVELOPMENT_ADVANCED|SCOUTED|BUSTED|ARCHIVED):(identity|stage|full):([a-z0-9]+)$/.exec(id);
  if(decorated){
    const [,kind,lifecycle,detail,key]=decorated, steps=parseMixKey(key!);
    if(!steps||!mapMarkerKinds.includes(kind as MapMarkerKey))return undefined;
    const stage=lifecycle as PlaceLifecycle, mode=detail as MarkerDetail;
    if(kind==='REGION'||kind==='AREA'||kind==='SECTOR'||kind==='PLACE')
      return ()=>containerMarkerImage(kind,stage,steps,mode);
    const framed=hasDiscArtwork(kind!)&&mixTotal(steps)>0;
    return ()=>withMix(markerImage(kind as MapMarkerKey,stage,mode,framed),steps,framed);
  }
  const gym=id.startsWith(PREFIX+'gym:');
  const group=new RegExp(`^${PREFIX}(\\d+):(\\d+):([a-z0-9]+)$`,'u').exec(gym?id.replace(PREFIX+'gym:',PREFIX):id);
  if(group){const steps=parseMixKey(group[3]!);return steps?()=>groupMarkerImage(Number(group[1]),Number(group[2]),steps,gym):undefined;}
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
// Keep the count on a clear patch of the wall, inside the discipline ring.
function gymGroupFace(context:CanvasRenderingContext2D,label:string,steps:DisciplineMix){
  context.save();
  context.beginPath();
  context.arc(20,20,rockFace.radius,0,Math.PI*2);
  context.clip();
  context.save();
  const box=rockFace.disc;
  context.translate(box.x,box.y);
  context.scale(box.width/40,box.height/40);
  for(const [color,path] of wallLayers){
    context.fillStyle=color;
    context.fill(new Path2D(path));
  }
  context.restore();
  const width=[0,15,21,25,27][label.length]??27;
  context.beginPath();
  context.roundRect(20-width/2,12.5,width,15,7.5);
  context.strokeStyle='#00334a';context.lineWidth=2;context.stroke();
  context.fillStyle='white';context.fill();
  context.fillStyle='#073447';
  context.font=`bold ${label.length>3?9:label.length>2?11:13}px sans-serif`;
  context.fillText(label,20,20.6,width-4);
  context.restore();
  if(mixTotal(steps))paintMix(context,steps);
}

/** Ring geometry for group counts, in the 40-unit box. */
export const disciplineRing={radius:16,width:4} as const;
/** A count on a white disc ringed by its discipline mix, centred on the group's point like every place marker. A group
 * of opportunities only is drawn as an opportunity group. */
export function groupMarkerImage(places:number,opportunities:number,steps:Readonly<Record<Discipline,number>>,gym=false):ImageData{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw map groups');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy}=markerGeometry.centre,r=18.6;
  context.textAlign='center';context.textBaseline='middle';
  if(!places)return discoveryGroupImage('OPPORTUNITY',compactCount(opportunities),false);
  context.save();context.shadowColor='rgba(16,42,67,.4)';context.shadowBlur=2;context.shadowOffsetY=.8;
  context.beginPath();context.arc(cx,cy,r+0.6,0,Math.PI*2);context.fillStyle='#ffffff';context.fill();context.restore();
  const label=compactCount(places);
  if(gym)gymGroupFace(context,label,steps);
  else{
    drawDisciplineRing(context,cx,cy,disciplineRing.radius,disciplineRing.width,steps);
    context.beginPath();context.arc(cx,cy,r+0.4,0,Math.PI*2);context.strokeStyle='rgba(31,45,36,.55)';context.lineWidth=0.5;context.stroke();
    context.fillStyle='#16241b';context.font=`bold ${countFont(label)}px sans-serif`;
    context.fillText(label,cx,cy+0.6,(disciplineRing.radius-disciplineRing.width/2)*2-2);
  }
  if(opportunities){
    const chip=compactCount(opportunities),width=Math.max(11,chip.length*5+5),height=9,x=cx+r-width+4,y=cy+r-height+3;
    context.beginPath();context.roundRect(x,y,width,height,height/2);context.fillStyle=OPPORTUNITY_COLOR;context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=1.2;context.stroke();
    context.fillStyle='#3a2400';context.font='bold 7px sans-serif';context.fillText(chip,x+width/2,y+height/2+0.4,width-2);
  }
  return context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}

const CONTAINER_PREFIX='rockexplorer-container:';
/** A region, area or sector marker: its landscape, lifecycle badge and the discipline ring of what it holds. */
export function containerImageId(kind:ContainerKind,lifecycle:string,mix:DisciplineMix|undefined):string{
  return `${CONTAINER_PREFIX}${kind}:${lifecycle}:${mix?mixKey(mix):'none'}`;
}

/**
 * Discovery groups (user, 2026-11-13). Search areas group only with search areas, whatever they search for, and
 * opportunities only with opportunities. Neither joins the other or a place group.
 * - SEARCH_AREA: a plain magnifying glass, with no boulder or cliff in it, and the count in its glass.
 * - OPPORTUNITY: an amber diamond and a count on a pale capsule.
 * The label is the renderer's abbreviated count (supercluster's point_count_abbreviated, or compactCount), so the
 * number of distinct sprites stays bounded.
 */
export type DiscoveryGroupFamily='SEARCH_AREA'|'OPPORTUNITY';
export const DISCOVERY_GROUP_FAMILIES:readonly DiscoveryGroupFamily[]=['SEARCH_AREA','OPPORTUNITY'];
const DISCOVERY_PREFIX='rockexplorer-discovery-group:';
const DISCOVERY_LABEL=/^~?(?:\d{1,4}|\d{1,3}(?:\.\d)?k|1M\+)$/u;
/** The sprite id prefix of one discovery family, for renderers that build ids in a style expression. */
export const discoveryGroupImagePrefix=(family:DiscoveryGroupFamily)=>`${DISCOVERY_PREFIX}${family}:`;
export function discoveryGroupImageId(family:DiscoveryGroupFamily,count:number|string,selected=false):string{
  return `${discoveryGroupImagePrefix(family)}${typeof count==='number'?compactCount(count):count}:${selected?1:0}`;
}
export function parseDiscoveryGroupImageId(id:string):{family:DiscoveryGroupFamily;label:string;selected:boolean}|undefined{
  if(!id.startsWith(DISCOVERY_PREFIX))return undefined;
  const match=/^(SEARCH_AREA|OPPORTUNITY):([^:]+):([01])$/u.exec(id.slice(DISCOVERY_PREFIX.length));
  if(!match||!DISCOVERY_LABEL.test(match[2]!))return undefined;
  return {family:match[1] as DiscoveryGroupFamily,label:match[2]!,selected:match[3]==='1'};
}
/** Selection ink around a discovery group, as around a selected marker. */
const SELECTED_INK='#102a43';
/** Amber diamond for discovery. A capsule distinguishes a lead count from a discipline ring. */
export function leadBadge(label:string) {
  const width=label.length===1?25:label.length===2?31:38
  const x=20-width/2
  return {x,width,fill:'#fff5da',ink:leadPalette.ink,edge:leadPalette.edge,accent:leadPalette.accent,
    diamond:'M'+(x+7)+' 13.5l5 6.5-5 6.5L'+(x+2)+' 20Z',
    font:label.length>3?9:12}
}
const countFont=(label:string)=>label.length>3?8:label.length>2?10:12;
/** One discovery group bitmap in the shared 40-unit box, centred on the group's point. `pixels` is the bitmap's
 * width: MARKER_IMAGE_PIXELS by default; renderers that hold many distinct counts may ask for a smaller one. */
export function discoveryGroupImage(family:DiscoveryGroupFamily,label:string,selected:boolean,pixels=MARKER_IMAGE_PIXELS):ImageData{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=pixels;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw map groups');
  context.scale(pixels/40,pixels/40);context.textAlign='center';context.textBaseline='middle';
  if(family==='SEARCH_AREA'){
    const {cx,cy,r,glass,handle}=markerGeometry.lens;
    context.lineCap='round';
    context.beginPath();context.moveTo(...handle[0]);context.lineTo(...handle[1]);
    context.strokeStyle='#ffffff';context.lineWidth=6.2;context.stroke();context.strokeStyle=SEARCH_LENS_COLOR;context.lineWidth=3.8;context.stroke();
    if(selected){context.beginPath();context.arc(cx,cy,r+3.2,0,Math.PI*2);context.strokeStyle=SELECTED_INK;context.lineWidth=1.8;context.stroke();}
    context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.fillStyle='#ffffff';context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=4.4;context.stroke();context.strokeStyle=SEARCH_LENS_COLOR;context.lineWidth=2.6;context.stroke();
    context.fillStyle='#1e293b';context.font=`bold ${countFont(label)}px sans-serif`;context.fillText(label,cx,cy+0.6,glass*2-3);
  }else{
    const badge=leadBadge(label)
    context.beginPath();context.roundRect(badge.x,10,badge.width,20,10)
    context.strokeStyle='#fff';context.lineWidth=2.8;context.stroke()
    context.fillStyle=badge.fill;context.fill()
    context.strokeStyle=selected?SELECTED_INK:badge.edge;context.lineWidth=selected?2:1;context.stroke()
    context.fillStyle=badge.accent;context.fill(new Path2D(badge.diamond))
    context.fillStyle=badge.ink;context.font='bold '+badge.font+'px sans-serif'
    context.fillText(label,24,20.6,badge.width-14)
  }
  const data=context.getImageData(0,0,pixels,pixels);
  return new ImageData(new Uint8ClampedArray(data.data),pixels,pixels);
}
