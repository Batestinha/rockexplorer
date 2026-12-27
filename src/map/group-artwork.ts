import {hasDiscArtwork} from './rock-art.js';
import {withCount} from './marker-badges.js';
import {drawLeadBadge,isLeadArtwork,type LeadArtwork} from './lead-artwork.js';
import {withMix} from './mix-ring.js';
import {markerDetail,type MarkerDetail} from './marker-sizes.js';
import {mapMarkerKinds,markerImage,type MapMarkerKey} from './presentation-registry.js';
import type {PlaceLifecycle} from './vocabulary.js';
import {isGymGroup} from './hierarchy.js';
import {drawLead,MARKER_IMAGE_PIXELS,SEARCH_LENS_COLOR,markerGeometry} from './place-artwork.js';
import {MARKER_FAMILIES,groupComposition,type MarkerFamily} from './marker-collapse.js';
import type {MapNodeV1} from './hierarchy.js';
import {type DisciplineMix,mixTotal,mixKey,parseMixKey,sumMixes,type Discipline} from './discipline-mix.js';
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
export type GroupFace=ContainerKind|'BOULDER'|'CLIFF'|'ROCKS'|'CLIMBING_FACILITY';
export function groupArtwork(kinds:readonly string[]):GroupFace{
  const first=kinds[0];
  if(!kinds.every(k=>k===first))return kinds.every(k=>k==='BOULDER'||k==='CLIFF')?'ROCKS':'PLACE';
  switch(first){
    case 'REGION':case 'AREA':case 'SECTOR':case 'BOULDER':case 'CLIFF':case 'CLIMBING_FACILITY':return first;
    default:return 'PLACE';
  }
}
export function groupImageId(node:MapNodeV1,mixes?:ReadonlyMap<string,DisciplineMix>):string{
  const {places,opportunities}=groupCounts(node.immediateMemberCount,groupComposition(node));
  const counted=node.children.filter(child=>(child.family??'PLACE')!=='CANDIDATE').map(child=>child.placeId);
  const face=isGymGroup(node)?'gym':groupArtwork(node.children.map(c=>c.kind));
  return `${PREFIX}${face}:${places}:${opportunities}:${mixes?mixKey(sumMixes(counted,mixes)):'none'}`;
}
// One decoder for 2D vector pins and the image adapters used by 3D maps.
export function parsePlaceImageId(id:string){
  const decorated=/^rock-art:([A-Z_]+):(DEVELOPMENT_STARTED|DEVELOPMENT_ADVANCED|SCOUTED|BUSTED|ARCHIVED):(identity|stage|full):([a-z0-9]+)$/.exec(id);
  const legacy=/^rockexplorer-container:(REGION|AREA|SECTOR|PLACE):([A-Z_]+):([a-z0-9]+)$/.exec(id);
  const plain=/^rockdev-marker-([A-Z_]+)-([A-Z_]+)$/.exec(id);
  const match=decorated??legacy??plain;
  if(!match)return;
  const kind=match[1] as MapMarkerKey,stage=match[2] as PlaceLifecycle;
  const steps=parseMixKey(decorated?.[4]??legacy?.[3]??'none');
  if(!steps||!mapMarkerKinds.includes(kind))return;
  return {kind,stage,detail:(decorated?.[3]??'full') as MarkerDetail,steps};
}
export function parsePlaceGroupId(id:string){
  if(!id.startsWith(PREFIX))return;
  const group=/^(?:(gym|REGION|AREA|SECTOR|PLACE|BOULDER|CLIFF|ROCKS):)?(\d+):(\d+):([a-z0-9]+)$/u.exec(id.slice(PREFIX.length));
  if(!group)return;
  const steps=parseMixKey(group[4]!);
  const face=group[1]==='gym'?'CLIMBING_FACILITY':(group[1]??'PLACE') as GroupFace;
  return steps?{face,places:Number(group[2]),opportunities:Number(group[3]),steps}:undefined;
}
export function groupImageFactory(id:string):(()=>ImageData)|undefined{
  const discovery=parseDiscoveryGroupImageId(id);
  if(discovery)return()=>discoveryGroupImage(discovery.family,discovery.label,discovery.selected,MARKER_IMAGE_PIXELS,discovery.artwork);
  const group=parsePlaceGroupId(id);
  if(group)return()=>groupMarkerImage(group.places,group.opportunities,group.steps,group.face);
  if(id.startsWith('rockdev-marker-'))return;
  const place=parsePlaceImageId(id);
  if(!place)return;
  const {kind,stage,detail,steps}=place;
  if(kind==='REGION'||kind==='AREA'||kind==='SECTOR'||kind==='PLACE')
    return ()=>containerMarkerImage(kind,stage,steps,detail);
  const framed=hasDiscArtwork(kind)&&mixTotal(steps)>0;
  return ()=>withMix(markerImage(kind,stage,detail,framed),steps,framed);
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
// A group retains the artwork and aggregate discipline ring of its members.
// A mixed rock group uses both silhouettes, independent of climbing style.
export const mixedBoulder=[
  ['#243342','M6 23 14 16 22 17 25 22 20 30H10Z'],
  ['#667d8c','M8 23 16 18 21 19 18 28H11Z'],
  ['#c7d7db','M8 23 14 17 22 18 15 21Z'],
] as const;
function groupBase(face:GroupFace,steps:DisciplineMix){
  const stage='DEVELOPMENT_STARTED';
  if(face==='REGION'||face==='AREA'||face==='SECTOR'||face==='PLACE')
    return containerMarkerImage(face,stage,steps,'identity');
  if(face!=='ROCKS'){
    const framed=mixTotal(steps)>0;
    return withMix(markerImage(face,stage,'identity',framed),steps,framed);
  }
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=MARKER_IMAGE_PIXELS;
  const c=canvas.getContext('2d')!;
  c.putImageData(markerImage('CLIFF',stage,'identity',true),0,0);
  c.scale(MARKER_IMAGE_PIXELS/40,MARKER_IMAGE_PIXELS/40);
  for(const [fill,path] of mixedBoulder){c.fillStyle=fill;c.fill(new Path2D(path));}
  return withMix(c.getImageData(0,0,canvas.width,canvas.height),steps,true);
}
export function groupMarkerImage(places:number,opportunities:number,steps:Readonly<Record<Discipline,number>>,face:GroupFace|boolean='PLACE'):ImageData{
  if(!places)return discoveryGroupImage('OPPORTUNITY',compactCount(opportunities),false);
  const kind=typeof face==='boolean'?(face?'CLIMBING_FACILITY':'PLACE'):face;
  return withCount(groupBase(kind,steps),compactCount(places));
}

const CONTAINER_PREFIX='rockexplorer-container:';
/** A region, area or sector marker: its landscape, lifecycle badge and the discipline ring of what it holds. */
export function containerImageId(kind:ContainerKind,lifecycle:string,mix:DisciplineMix|undefined):string{
  return `${CONTAINER_PREFIX}${kind}:${lifecycle}:${mix?mixKey(mix):'none'}`;
}

export type DiscoveryGroupFamily='SEARCH_AREA'|'OPPORTUNITY';
export const DISCOVERY_GROUP_FAMILIES:readonly DiscoveryGroupFamily[]=['SEARCH_AREA','OPPORTUNITY'];
const DISCOVERY_PREFIX='rockexplorer-discovery-group:';
const DISCOVERY_LABEL=/^~?(?:\d{1,4}|\d{1,3}(?:\.\d)?k|1M\+)$/u;
/** The sprite id prefix of one discovery family, for renderers that build ids in a style expression. */
export const discoveryGroupImagePrefix=(family:DiscoveryGroupFamily)=>`${DISCOVERY_PREFIX}${family}:`;
// Keep legacy identifiers for a mixed group and for the search lens.
// A uniform group also needs its artwork in the key: a filter can change
// the face without changing the displayed number.
export function discoveryGroupImageId(family:DiscoveryGroupFamily,count:number|string,selected=false,artwork:LeadArtwork='LEAD'):string{
  const suffix=family==='OPPORTUNITY'&&artwork!=='LEAD'?':'+artwork:'';
  return `${discoveryGroupImagePrefix(family)}${typeof count==='number'?compactCount(count):count}:${selected?1:0}${suffix}`;
}
export function parseDiscoveryGroupImageId(id:string):{family:DiscoveryGroupFamily;label:string;selected:boolean;artwork?:LeadArtwork}|undefined{
  if(!id.startsWith(DISCOVERY_PREFIX))return undefined;
  const match=/^(SEARCH_AREA|OPPORTUNITY):([^:]+):([01])(?::([A-Z_]+))?$/u.exec(id.slice(DISCOVERY_PREFIX.length));
  if(!match||!DISCOVERY_LABEL.test(match[2]!))return undefined;
  const artwork=match[4];
  if(artwork!==undefined&&(match[1]!=='OPPORTUNITY'||!isLeadArtwork(artwork)))return undefined;
  return {family:match[1] as DiscoveryGroupFamily,label:match[2]!,selected:match[3]==='1',...(artwork?{artwork}:{})};
}
/** Selection ink around a discovery group, as around a selected marker. */
const SELECTED_INK='#102a43';
export function discoveryGroupImage(family:DiscoveryGroupFamily,label:string,selected:boolean,pixels=MARKER_IMAGE_PIXELS,artwork:LeadArtwork='LEAD'):ImageData{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=pixels;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw Error('Browser cannot draw map groups');
  context.scale(pixels/40,pixels/40);context.textAlign='center';context.textBaseline='middle';
  if(family==='SEARCH_AREA'){
    const {cx,cy,r,handle}=markerGeometry.lens;
    context.lineCap='round';
    context.beginPath();context.moveTo(...handle[0]);context.lineTo(...handle[1]);
    context.strokeStyle='#ffffff';context.lineWidth=6.2;context.stroke();context.strokeStyle=SEARCH_LENS_COLOR;context.lineWidth=3.8;context.stroke();
    if(selected){context.beginPath();context.arc(cx,cy,r+3.2,0,Math.PI*2);context.strokeStyle=SELECTED_INK;context.lineWidth=1.8;context.stroke();}
    context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.fillStyle='#ffffff';context.fill();
    context.strokeStyle='#ffffff';context.lineWidth=4.4;context.stroke();context.strokeStyle=SEARCH_LENS_COLOR;context.lineWidth=2.6;context.stroke();
  }else{
    drawLead(context,artwork,selected);
  }
  const badge=family==='OPPORTUNITY'&&artwork!=='LEAD'?drawLeadBadge:undefined;
  return withCount(context.getImageData(0,0,pixels,pixels),label,badge);
}
