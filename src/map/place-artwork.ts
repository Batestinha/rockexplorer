import type {AreaArtwork,CandidateMarkerPresentation,PlaceKind,SearchAreaPresentation} from './vocabulary.js';
import {boulderSvg,parkingSvg,rockClusterSvg,rockfallReceivingSvg,weatheredBedrockSvg} from './place-artwork-svg.js';
import {ropedArtworkSvg,ropedArtwork,type RopedArtworkKey} from './roped-artwork.js';

import {artificialClimbingSvg} from './facility-artwork-svg.js';
import {facilityCapabilities,type FacilityDetails} from '../climbing/facility.js';
import {protectionGearGeometry,protectionGearOutlines,protectionGearSvg,type ProtectionGear} from './protection-gear.js';

/** One short shared URL per artwork; data URLs only where object URLs are unavailable. */
export function artworkUrl(svg:string) {
  if(typeof URL.createObjectURL==='function'&&typeof Blob!=='undefined')
    try{return URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));}catch{/* fall through */}
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
export const protectionGearPresentation=Object.fromEntries(Object.entries(protectionGearSvg).map(([key,svg])=>[key,{svg,url:artworkUrl(svg)}])) as Record<ProtectionGear,{svg:string;url:string}>;
const boulderUrl=artworkUrl(boulderSvg),rockClusterUrl=artworkUrl(rockClusterSvg),
  rockfallReceivingUrl=artworkUrl(rockfallReceivingSvg),weatheredBedrockUrl=artworkUrl(weatheredBedrockSvg);

/**
 * The parking pin: one SVG, drawn by the legend row, the 2D map marker and the marker bitmaps the 3D
 * renderers use. Its tip stands on the parking spot, so renderers anchor it at the bottom centre.
 */
export const parkingPinPresentation={label:'Parking',color:'#1f2937',ink:'#ffffff',svg:parkingSvg,url:artworkUrl(parkingSvg),
  /** Geometry inside the 40-unit marker box: head centre and radius, and the tip the pin stands on. */
  head:{cx:20,cy:15.5,r:12.5},tip:{x:20,y:38.5}} as const;

/** How sketch-placed objects differ on the map: a grey ring just outside a marker, and a dashed container outline. */
export const sketchPresentation={ring:'#64748b',ringScale:0.56,ringWidth:2,dash:[2,2]} as const;
/** A very rough sketch point (isVeryRough, user 2026-11-10): the marker faded, and a dashed ring beyond the grey
 * sketch ring. Sizes are in the 40-unit marker box, like the sketch ring's radius. */
export const veryRoughPresentation={ring:'#64748b',ringScale:0.76,ringWidth:2.4,dash:[5,3.5],markerOpacity:0.4} as const;
export const VERY_ROUGH_RING_IMAGE='rockexplorer-very-rough-ring';

/**
 * What a marker says (user decisions 2026-11-12, plans/marker-language.md). One visual language for every family:
 * - PLACE: a confirmed place. Its full-colour artwork is the marker (no white plate), with a lifecycle badge.
 * - OPPORTUNITY: a suggestion from a machine or an import. The same artwork with an amber outline, 75% size, and the
 *   amber "?" Opportunities badge (user, 2026-11-13; it had no badge before). Never a magnifying glass.
 * - SEARCH: a search area someone chose. A magnifying glass whose glass shows what is searched for (a boulder or
 *   a cliff), with no lifecycle badge.
 */
export type MarkerRole='PLACE'|'OPPORTUNITY'|'SEARCH';
export const OPPORTUNITY_COLOR='#e8930c';
/** Opportunities recede behind places: drawn at this fraction of a place marker. */
export const OPPORTUNITY_SCALE=0.75;
export const SEARCH_LENS_COLOR='#334155';
/** Search areas are open until someone searched and found nothing (stored as BUSTED). */
export type SearchState='OPEN'|'SEARCHED';
/** A negative discovery keeps its original artwork, crossed out with a contrasting, white-edged slash. */
export const bustedStrike={color:'#b91c1c',edge:'#ffffff',width:2.8,edgeWidth:5,
  SEARCH:{x1:6,y1:29,x2:29,y2:6},OPPORTUNITY:{x1:8,y1:31,x2:32,y2:9}} as const;
function drawBustedStrike(context:CanvasRenderingContext2D,role:'SEARCH'|'OPPORTUNITY') {
  const line=bustedStrike[role];context.save();context.lineCap='round';
  context.beginPath();context.moveTo(line.x1,line.y1);context.lineTo(line.x2,line.y2);
  context.strokeStyle=bustedStrike.edge;context.lineWidth=bustedStrike.edgeWidth;context.stroke();
  context.strokeStyle=bustedStrike.color;context.lineWidth=bustedStrike.width;context.stroke();context.restore();
}

/**
 * One marker artwork per presented type. Every direct candidate, from any pipeline, is a boulder opportunity;
 * terrain opportunities show their terrain. Saved search areas show what they are searching for.
 */
export type PlaceArtworkKey='CLIMBING_FACILITY'|'GYM_BOULDERING'|'GYM_ROPED'|'GYM_MIXED'|RopedArtworkKey|'MACHINE_CLIFF'|'BOULDER'|'MACHINE_BOULDER'|AreaArtwork|'BOULDER_SEARCH_AREA'|'CLIFF_SEARCH_AREA'|'GUIDE_WHEREABOUTS';
/** Candidate feeds never classify protection. Saved places may carry the owner’s recorded summary. */
export type PlaceObjectArtworkKey=PlaceArtworkKey;
export const placeArtworkKeys=['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED','CLIFF','SPORT_ROUTE','TRAD_ROUTE','MIXED_ROUTE','MACHINE_CLIFF','BOULDER','MACHINE_BOULDER','COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED','BOULDER_SEARCH_AREA','CLIFF_SEARCH_AREA','GUIDE_WHEREABOUTS'] as const satisfies readonly PlaceArtworkKey[];
/** Kept for applications that still draw a generated whereabouts search area; sectors now carry their own sketch placement. */
export const WHEREABOUTS_LABEL='Drawn where the guide\'s sketch hangs · the real position is not known';

const cliffUrl=artworkUrl(ropedArtworkSvg.CLIFF),gymUrl=artworkUrl(artificialClimbingSvg);
/**
 * `fillCircle` artwork covers a disc edge to edge (cliff landscapes, gym holds); every other artwork is drawn on its
 * own, outlined, with no plate behind it. `ring` is the type colour of a disc's rim. Boulders carry no protection
 * chip: every boulder is climbed over pads, so the chip said nothing and hid half the rock.
 */
export const placeArtworkPresentation:Record<PlaceArtworkKey,{label:string;ring:string;url:string;role:MarkerRole;fillCircle?:boolean;protectionGear?:ProtectionGear}>={
  CLIMBING_FACILITY:{label:'Climbing Gym',ring:'#087f8c',url:gymUrl,role:'PLACE',fillCircle:true},
  GYM_BOULDERING:{label:'Climbing Gym · Bouldering',ring:'#087f8c',url:gymUrl,role:'PLACE',fillCircle:true,protectionGear:'BOULDER'},
  GYM_ROPED:{label:'Climbing Gym · Sport climbing',ring:'#087f8c',url:gymUrl,role:'PLACE',fillCircle:true,protectionGear:'SPORT'},
  GYM_MIXED:{label:'Climbing Gym · Mixed',ring:'#087f8c',url:gymUrl,role:'PLACE',fillCircle:true,protectionGear:'BOULDER_ROPED'},
  CLIFF:{label:'Cliff',ring:'#855a32',url:cliffUrl,role:'PLACE',fillCircle:true},
  SPORT_ROUTE:{label:'Sport climbing',ring:'#855a32',url:cliffUrl,role:'PLACE',fillCircle:true,protectionGear:'SPORT'},
  TRAD_ROUTE:{label:'Traditional',ring:'#855a32',url:cliffUrl,role:'PLACE',fillCircle:true,protectionGear:'TRAD'},
  MIXED_ROUTE:{label:'Mixed',ring:'#855a32',url:cliffUrl,role:'PLACE',fillCircle:true,protectionGear:'MIXED'},
  MACHINE_CLIFF:{label:'Cliff',ring:'#855a32',url:cliffUrl,role:'OPPORTUNITY',fillCircle:true},
  BOULDER:{label:'Boulder',ring:'#1766b4',url:boulderUrl,role:'PLACE'},
  MACHINE_BOULDER:{label:'Boulder',ring:'#1766b4',url:boulderUrl,role:'OPPORTUNITY'},
  COMPLEX_CLUSTER:{label:'Rock cluster',ring:'#6b4fbb',url:rockClusterUrl,role:'OPPORTUNITY'},
  ROCKFALL_RECEIVING:{label:'Rockfall receiving area',ring:'#b5470b',url:rockfallReceivingUrl,role:'OPPORTUNITY'},
  EXPOSED_BEDROCK:{label:'Exposed bedrock',ring:'#2f6f3e',url:weatheredBedrockUrl,role:'OPPORTUNITY'},
  UNCLASSIFIED:{label:'Imported area',ring:'#475569',url:boulderUrl,role:'OPPORTUNITY'},
  BOULDER_SEARCH_AREA:{label:'Boulder search area',ring:SEARCH_LENS_COLOR,url:boulderUrl,role:'SEARCH'},
  CLIFF_SEARCH_AREA:{label:'Cliff search area',ring:SEARCH_LENS_COLOR,url:cliffUrl,role:'SEARCH',fillCircle:true},
  GUIDE_WHEREABOUTS:{label:WHEREABOUTS_LABEL,ring:SEARCH_LENS_COLOR,url:boulderUrl,role:'SEARCH'},
};

const AREA_KINDS=new Set<string>(['SCOUTING_AREA','CLIFF_TO_APRON']);
/** Candidate areas without a recorded detector predate area types; they show as clusters. */
export function candidateArtwork(candidate:{candidateKind:CandidateMarkerPresentation['candidateKind'];areaType?:AreaArtwork|undefined}):PlaceObjectArtworkKey {
  if(candidate.candidateKind==='POTENTIAL_CLIFF')return 'MACHINE_CLIFF';
  if(!AREA_KINDS.has(candidate.candidateKind))return 'MACHINE_BOULDER';
  return candidate.areaType??(candidate.candidateKind==='CLIFF_TO_APRON'?'ROCKFALL_RECEIVING':'COMPLEX_CLUSTER');
}
/** Saved search areas carry their prospect on the current place contract. */
export const placeProspect=(place:object):SearchAreaPresentation|undefined=>(place as {prospect?:SearchAreaPresentation}).prospect;
/** A search area searches for boulders unless it says cliffs; how it came about (by hand, from an opportunity,
 * from a guide's sketch) is told by its panel, not its marker. */
export function placeArtwork(place:{kind:PlaceKind;prospect?:SearchAreaPresentation|undefined;sketch?:boolean|undefined;protectionStyle?:unknown;facility?:FacilityDetails|undefined}):PlaceObjectArtworkKey|undefined {
  if(place.kind==='CLIMBING_FACILITY'){const {bouldering,roped}=facilityCapabilities(place.facility);
    return bouldering&&roped?'GYM_MIXED':bouldering?'GYM_BOULDERING':roped?'GYM_ROPED':'CLIMBING_FACILITY';}
  if(place.kind==='CLIFF')return ropedArtwork(place.protectionStyle);
  if(place.kind==='BOULDER')return 'BOULDER';
  if(place.kind!=='SEARCH_AREA')return undefined;
  if(place.prospect?.target==='CLIFFS')return 'CLIFF_SEARCH_AREA';
  // A search area the owner made from a guide's rough sketch anchor: whereabouts, not a prospect anyone chose.
  return place.sketch?'GUIDE_WHEREABOUTS':'BOULDER_SEARCH_AREA';
}

/**
 * Marker geometry in a 40×40 box centred on the place's point, shared by the canvas images and the SVG twin.
 * - disc: artwork that fills a circle, lettered containers and groups;
 * - glyph: the box free-standing artwork is fitted into, outlined by a thin white edge (`halo`) and, outside it, the
 *   place's type colour (`placeOutline`, blue for a boulder) or, for opportunities, amber (`opportunityOutline`). The
 *   coloured outline keeps a place legible on busy imagery and ahead of the opportunities around it;
 * - badge: the lifecycle badge, places only; gear: the protection chip at the opposite corner;
 * - lens: a search area's magnifying glass, its glass centred up-left so the handle reaches the corner.
 */
export const markerGeometry={centre:{cx:20,cy:20},disc:{r:15},glyph:{width:36,height:26},halo:0.9,placeOutline:2.1,opportunityOutline:2.4,
  badge:{cx:32.5,cy:30.5,r:5.5},lens:{cx:17,cy:17,r:12.5,glass:11.2,handle:[[25.6,25.6],[35.4,35.4]] as const}} as const;

/** Where free-standing artwork of this aspect ratio sits in the glyph box (or a smaller box, for the lens). */
export function artworkBox(width:number,height:number,box:{cx:number;cy:number;width:number;height:number}={...markerGeometry.centre,...markerGeometry.glyph}) {
  const scale=Math.min(box.width/width,box.height/height),w=width*scale,h=height*scale;
  return {x:box.cx-w/2,y:box.cy-h/2,width:w,height:h};
}
/** The art box inside a search lens. */
export const lensArtBox={cx:markerGeometry.lens.cx,cy:markerGeometry.lens.cy+0.6,width:19,height:15} as const;

const naturalSize=(image:HTMLImageElement)=>({width:image.naturalWidth||image.width,height:image.naturalHeight||image.height});
const gearImages=new Map<ProtectionGear,HTMLImageElement>();
const images=new Map<PlaceArtworkKey|'PARKING',HTMLImageElement>();
let loading:Promise<void>|undefined;
async function decodeArtwork(url:string) {
  const image=new Image();image.decoding='async';image.src=url;
  await image.decode();return image;
}
/** Decode every artwork once. Markers drawn before this resolves show their outline only. */
export function loadPlaceArtwork():Promise<void> {
  loading??=Promise.all([
    ...Object.entries(protectionGearPresentation).map(async ([key,value])=>{gearImages.set(key as ProtectionGear,await decodeArtwork(value.url));}),
    ...placeArtworkKeys.map(async key=>{images.set(key,await decodeArtwork(placeArtworkPresentation[key].url));}),
    (async()=>{images.set('PARKING',await decodeArtwork(parkingPinPresentation.url));})(),
  ]).then(()=>undefined,error=>{loading=undefined;throw error;});
  return loading;
}
export const placeArtworkLoaded=()=>images.size===placeArtworkKeys.length+1&&gearImages.size===Object.keys(protectionGearSvg).length;
/** Part of renderer image-cache keys, so markers drawn before decoding are replaced. */
export const artworkRevision=()=>placeArtworkLoaded()?'art':'plate';

/** Marker bitmaps are drawn at six times the 40-unit geometry and registered at pixel ratio 2 (120 CSS px), so they stay sharp up to the largest selected size. */
export const MARKER_IMAGE_PIXELS=240;
export const MARKER_IMAGE_CSS_PIXELS=MARKER_IMAGE_PIXELS/2;
export const MARKER_IMAGE_SCALE=MARKER_IMAGE_PIXELS/40;
/** Legend, filter, search-result and panel symbols share the map's size. */
export const LEGEND_SYMBOL_SIZE=44;
/**
 * Maps and legends draw the same 40-unit artwork at the same CSS size. Zooming changes the geography, not the
 * symbol's legibility. Selection adds 20%. The artwork now spans the box, so 44 px shows more of it than the
 * 64 px plates did, and neighbours overlap far less.
 */
export const MARKER_SIZE={regionZoom:11,region:LEGEND_SYMBOL_SIZE,detailZoom:18,detail:LEGEND_SYMBOL_SIZE,selectedScale:1.2} as const;
/** Size at a whole zoom level, for renderers that rebuild markers when it changes. */
export function markerDisplaySize(zoom:number,selected=false) {
  const {regionZoom,region,detailZoom,detail,selectedScale}=MARKER_SIZE;
  const t=Math.min(1,Math.max(0,(Math.round(zoom)-regionZoom)/(detailZoom-regionZoom)));
  return Math.round((region+(detail-region)*t)*(selected?selectedScale:1));
}

export type StageBadge={color:string;glyph:string;ink:string};
/** The Opportunities badge (user, 2026-11-13: opportunities carry the amber "?" of the legend, singly and in groups). */
export const OPPORTUNITY_BADGE:StageBadge={color:OPPORTUNITY_COLOR,glyph:'?',ink:'#ffffff'};
/** Where an opportunity's badge sits: at the corner of its 75% artwork, at a place badge's full size. */
export const opportunityBadgeGeometry={cx:markerGeometry.centre.cx+(markerGeometry.badge.cx-markerGeometry.centre.cx)*OPPORTUNITY_SCALE,
  cy:markerGeometry.centre.cy+(markerGeometry.badge.cy-markerGeometry.centre.cy)*OPPORTUNITY_SCALE,r:markerGeometry.badge.r} as const;
export function drawStageBadge(context:CanvasRenderingContext2D,badge:StageBadge,at:{cx:number;cy:number;r:number}=markerGeometry.badge) {
  const {cx,cy,r}=at;
  context.save();context.shadowColor='transparent';
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);
  context.fillStyle=badge.color;context.fill();context.strokeStyle='#ffffff';context.lineWidth=1.6;context.stroke();
  context.fillStyle=badge.ink;context.font=`bold ${Math.round(r*1.6)}px sans-serif`;context.textAlign='center';context.textBaseline='middle';
  context.fillText(badge.glyph,cx,cy+.5);
  context.restore();
}

function markerCanvas() {
  const canvas=document.createElement('canvas');canvas.width=MARKER_IMAGE_PIXELS;canvas.height=MARKER_IMAGE_PIXELS;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw new Error('Browser cannot draw place markers');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  return context;
}
function markerPixels(context:CanvasRenderingContext2D):ImageData {
  const pixels=context.getImageData(0,0,MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
  // Always return a distinct buffer; MapLibre may retain and mutate its view.
  return new ImageData(new Uint8ClampedArray(pixels.data),MARKER_IMAGE_PIXELS,MARKER_IMAGE_PIXELS);
}
function tinted(source:HTMLCanvasElement,color:string) {
  const canvas=document.createElement('canvas');canvas.width=source.width;canvas.height=source.height;
  const context=canvas.getContext('2d')!;context.drawImage(source,0,0);
  context.globalCompositeOperation='source-in';context.fillStyle=color;context.fillRect(0,0,canvas.width,canvas.height);
  return canvas;
}
/** Free-standing artwork with outlines grown around its own shape, outermost first, then the art itself. */
function drawOutlinedArt(context:CanvasRenderingContext2D,image:CanvasImageSource,box:{x:number;y:number;width:number;height:number},outlines:readonly {readonly color:string;readonly width:number}[]) {
  const art=document.createElement('canvas');art.width=art.height=MARKER_IMAGE_PIXELS;
  const own=art.getContext('2d')!;own.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);own.drawImage(image,box.x,box.y,box.width,box.height);
  for(const outline of outlines){
    const shape=tinted(art,outline.color);
    for(const radius of [outline.width,outline.width*0.5])for(let step=0;step<24;step++){
      const angle=step/24*Math.PI*2;context.drawImage(shape,Math.cos(angle)*radius,Math.sin(angle)*radius,40,40);
    }
  }
  context.drawImage(art,0,0,40,40);
}
/** Outlines grown around free-standing artwork, outermost first: the type colour of a place, amber for an opportunity. */
export function markerOutlines(key:PlaceArtworkKey):{color:string;width:number}[]{
  const {halo,placeOutline,opportunityOutline}=markerGeometry,presentation=placeArtworkPresentation[key];
  return presentation.role==='OPPORTUNITY'?[{color:OPPORTUNITY_COLOR,width:opportunityOutline},{color:'#ffffff',width:0.7}]
    :[{color:presentation.ring,width:placeOutline},{color:'#ffffff',width:halo}];
}
function drawDisc(context:CanvasRenderingContext2D,image:CanvasImageSource|undefined,ring:string,at:{cx:number;cy:number;r:number}) {
  const {cx,cy,r}=at;
  context.save();context.shadowColor='rgba(16,42,67,.4)';context.shadowBlur=2;context.shadowOffsetY=.8;
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.fillStyle='#84cbe1';context.fill();context.restore();
  if(image){context.save();context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.clip();context.drawImage(image,cx-r,cy-r,r*2,r*2);context.restore();}
  context.beginPath();context.arc(cx,cy,r+0.7,0,Math.PI*2);context.strokeStyle='#ffffff';context.lineWidth=1.4;context.stroke();
  context.beginPath();context.arc(cx,cy,r-0.9,0,Math.PI*2);context.strokeStyle=ring;context.lineWidth=1.8;context.stroke();
}
function drawLens(context:CanvasRenderingContext2D,key:PlaceArtworkKey) {
  const {cx,cy,r,glass,handle}=markerGeometry.lens,color=SEARCH_LENS_COLOR,image=images.get(key);
  context.save();
  context.lineCap='round';
  context.beginPath();context.moveTo(...handle[0]);context.lineTo(...handle[1]);
  context.strokeStyle='#ffffff';context.lineWidth=6.2;context.stroke();context.strokeStyle=color;context.lineWidth=3.8;context.stroke();
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.fillStyle='rgba(255,255,255,.45)';context.fill();
  if(image){
    if(placeArtworkPresentation[key].fillCircle){context.save();context.beginPath();context.arc(cx,cy,glass,0,Math.PI*2);context.clip();context.drawImage(image,cx-glass,cy-glass,glass*2,glass*2);context.restore();}
    else{const {width,height}=naturalSize(image);drawOutlinedArt(context,image,artworkBox(width,height,lensArtBox),[{color:'#ffffff',width:1.1}]);}
  }
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.strokeStyle='#ffffff';context.lineWidth=4.4;context.stroke();
  context.strokeStyle=color;context.lineWidth=2.6;context.stroke();
  context.restore();
}

/** The very-rough dashed ring as a bitmap twice the marker box, centred on the marker, so the same icon size
 * that draws a marker draws the ring past it. */
export function veryRoughRingImage():ImageData {
  const pixels=MARKER_IMAGE_PIXELS*2,canvas=document.createElement('canvas');canvas.width=pixels;canvas.height=pixels;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw new Error('Browser cannot draw place markers');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {ring,ringScale,ringWidth,dash}=veryRoughPresentation;
  context.setLineDash([...dash]);context.lineWidth=ringWidth;context.strokeStyle=ring;
  context.beginPath();context.arc(40,40,40*ringScale,0,Math.PI*2);context.stroke();
  const data=context.getImageData(0,0,pixels,pixels);
  return new ImageData(new Uint8ClampedArray(data.data),pixels,pixels);
}

/**
 * 120×120 bitmap of the parking pin in the 40-unit box, for renderers that draw bitmaps (Cesium, Google 3D).
 * Before the SVG is decoded the pin's head is drawn plain, as place markers show their outline only.
 */
export function parkingMarkerImage():ImageData {
  const context=markerCanvas(),image=images.get('PARKING'),{head,color,ink}=parkingPinPresentation;
  context.save();
  context.shadowColor='rgba(16,42,67,.45)';context.shadowBlur=2.5;context.shadowOffsetY=1;
  if(image)context.drawImage(image,0,0,40,40);
  else{context.beginPath();context.arc(head.cx,head.cy,head.r,0,Math.PI*2);context.fillStyle=color;context.fill();context.strokeStyle=ink;context.lineWidth=2;context.stroke();}
  context.restore();
  return markerPixels(context);
}

/**
 * 120×120 bitmap of the 40-unit geometry, used by MapLibre, Google 3D and Cesium. Places carry their lifecycle badge and
 * opportunities the Opportunities "?" (user, 2026-11-13); search areas carry none. Busted leads keep their artwork, crossed out.
 */
export function placeMarkerImage(key:PlaceArtworkKey,badge?:StageBadge,searchState:SearchState='OPEN',busted=false):ImageData {
  const context=markerCanvas(),presentation=placeArtworkPresentation[key],image=images.get(key),{centre,disc}=markerGeometry;
  if(presentation.role==='SEARCH'){
    drawLens(context,key);if(busted||searchState==='SEARCHED')drawBustedStrike(context,'SEARCH');return markerPixels(context);
  }
  context.save();
  if(presentation.role==='OPPORTUNITY'){context.translate(centre.cx,centre.cy);context.scale(OPPORTUNITY_SCALE,OPPORTUNITY_SCALE);context.translate(-centre.cx,-centre.cy);}
  const ring=presentation.role==='OPPORTUNITY'?OPPORTUNITY_COLOR:presentation.ring;
  if(presentation.fillCircle)drawDisc(context,image,ring,{...centre,r:disc.r});
  else if(image){const {width,height}=naturalSize(image);drawOutlinedArt(context,image,artworkBox(width,height),markerOutlines(key));}
  else{context.beginPath();context.arc(centre.cx,centre.cy,disc.r*0.6,0,Math.PI*2);context.strokeStyle=ring;context.lineWidth=2;context.stroke();}
  if(presentation.protectionGear){
    const gear=gearImages.get(presentation.protectionGear),g=protectionGearGeometry;
    if(gear){const {width,height}=naturalSize(gear);
      drawOutlinedArt(context,gear,artworkBox(width,height,{cx:g.cx,cy:g.cy,width:g.width,height:g.height}),protectionGearOutlines);}
  }
  context.restore();
  if(badge&&presentation.role==='PLACE'&&key!=='CLIMBING_FACILITY'&&!key.startsWith('GYM_'))drawStageBadge(context,badge);
  // An opportunity always carries its badge: the Opportunities "?" unless its review status names another stage.
  if(presentation.role==='OPPORTUNITY')drawStageBadge(context,badge??OPPORTUNITY_BADGE,opportunityBadgeGeometry);
  if(presentation.role==='OPPORTUNITY'&&busted)drawBustedStrike(context,'OPPORTUNITY');
  return markerPixels(context);
}
