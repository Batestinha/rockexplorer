import type {AreaArtwork,CandidateMarkerPresentation,PlaceKind,SearchAreaPresentation} from './vocabulary.js';
import {boulderSvg,parkingSvg,rockClusterSvg,rockfallReceivingSvg,weatheredBedrockSvg} from './place-artwork-svg.js';
import {ropedArtworkSvg,ropedArtwork,type RopedArtworkKey} from './roped-artwork.js';

import {artificialClimbingSvg} from './facility-artwork-svg.js';
import {facilityCapabilities,type FacilityDetails} from '../climbing/facility.js';
import {protectionGearGeometry,protectionGearSvg,type ProtectionGear} from './protection-gear.js';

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
 * One marker artwork per presented type. Every direct candidate, from any
 * pipeline, is a boulder. A magnifying glass identifies every opportunity;
 * saved development boulders keep their plain artwork.
 */
export type PlaceArtworkKey='CLIMBING_FACILITY'|'GYM_BOULDERING'|'GYM_ROPED'|'GYM_MIXED'|RopedArtworkKey|'MACHINE_CLIFF'|'BOULDER'|'MACHINE_BOULDER'|AreaArtwork|'MANUAL_SEARCH_AREA'|'GUIDE_WHEREABOUTS';
/** Candidate feeds never classify protection. Saved places may carry the owner’s recorded summary. */
export type PlaceObjectArtworkKey=PlaceArtworkKey;
export const placeArtworkKeys=['CLIMBING_FACILITY','GYM_BOULDERING','GYM_ROPED','GYM_MIXED','CLIFF','SPORT_ROUTE','TRAD_ROUTE','MIXED_ROUTE','MACHINE_CLIFF','BOULDER','MACHINE_BOULDER','COMPLEX_CLUSTER','ROCKFALL_RECEIVING','EXPOSED_BEDROCK','UNCLASSIFIED','MANUAL_SEARCH_AREA','GUIDE_WHEREABOUTS'] as const satisfies readonly PlaceArtworkKey[];
/** Kept for applications that still draw a generated whereabouts search area; sectors now carry their own sketch placement. */
export const WHEREABOUTS_LABEL='Drawn where the guide\'s sketch hangs · the real position is not known';

export const placeArtworkPresentation:Record<PlaceArtworkKey,{label:string;ring:string;url:string;magnifier:boolean;fillCircle?:boolean;protectionGear?:ProtectionGear}>={
  CLIMBING_FACILITY:{label:'Climbing Gym',ring:'#087f8c',url:artworkUrl(artificialClimbingSvg),magnifier:false,fillCircle:true},
  GYM_BOULDERING:{label:'Climbing Gym · Bouldering',ring:'#087f8c',url:artworkUrl(artificialClimbingSvg),magnifier:false,fillCircle:true,protectionGear:'BOULDER'},
  GYM_ROPED:{label:'Climbing Gym · Roped climbing',ring:'#087f8c',url:artworkUrl(artificialClimbingSvg),magnifier:false,fillCircle:true,protectionGear:'SPORT'},
  GYM_MIXED:{label:'Climbing Gym · Bouldering and ropes',ring:'#087f8c',url:artworkUrl(artificialClimbingSvg),magnifier:false,fillCircle:true,protectionGear:'BOULDER_ROPED'},
  CLIFF:{label:'Cliff',ring:'#855a32',url:artworkUrl(ropedArtworkSvg.CLIFF),magnifier:false,fillCircle:true},
  SPORT_ROUTE:{label:'Sport',ring:'#855a32',url:artworkUrl(ropedArtworkSvg.SPORT_ROUTE),magnifier:false,fillCircle:true,protectionGear:'SPORT'},
  TRAD_ROUTE:{label:'Traditional',ring:'#855a32',url:artworkUrl(ropedArtworkSvg.TRAD_ROUTE),magnifier:false,fillCircle:true,protectionGear:'TRAD'},
  MIXED_ROUTE:{label:'Mixed protection',ring:'#855a32',url:artworkUrl(ropedArtworkSvg.MIXED_ROUTE),magnifier:false,fillCircle:true,protectionGear:'MIXED'},
  MACHINE_CLIFF:{label:'Potential cliff',ring:'#855a32',url:artworkUrl(ropedArtworkSvg.CLIFF),magnifier:true,fillCircle:true},
  BOULDER:{label:'Boulder',ring:'#1766b4',url:boulderUrl,magnifier:false,protectionGear:'BOULDER'},
  MACHINE_BOULDER:{label:'Boulder',ring:'#1766b4',url:boulderUrl,magnifier:true,protectionGear:'BOULDER'},
  COMPLEX_CLUSTER:{label:'Rock cluster',ring:'#6b4fbb',url:rockClusterUrl,magnifier:true},
  ROCKFALL_RECEIVING:{label:'Rockfall receiving area',ring:'#b5470b',url:rockfallReceivingUrl,magnifier:true},
  EXPOSED_BEDROCK:{label:'Exposed bedrock',ring:'#2f6f3e',url:weatheredBedrockUrl,magnifier:true},
  UNCLASSIFIED:{label:'Imported search area',ring:'#475569',url:boulderUrl,magnifier:true},
  MANUAL_SEARCH_AREA:{label:'Search area · created by hand',ring:'#475569',url:boulderUrl,magnifier:true},
  GUIDE_WHEREABOUTS:{label:WHEREABOUTS_LABEL,ring:sketchPresentation.ring,url:boulderUrl,magnifier:true},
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
export function placeArtwork(place:{kind:PlaceKind;prospect?:SearchAreaPresentation|undefined;sketch?:boolean|undefined;protectionStyle?:unknown;facility?:FacilityDetails|undefined}):PlaceObjectArtworkKey|undefined {
  if(place.kind==='CLIMBING_FACILITY'){const {bouldering,roped}=facilityCapabilities(place.facility);
    return bouldering&&roped?'GYM_MIXED':bouldering?'GYM_BOULDERING':roped?'GYM_ROPED':'CLIMBING_FACILITY';}
  if(place.kind==='CLIFF')return ropedArtwork(place.protectionStyle);
  if(place.kind==='BOULDER')return 'BOULDER';
  if(place.kind!=='SEARCH_AREA')return undefined;
  // A search area the owner made from a guide's rough sketch anchor: whereabouts, not a prospect anyone chose.
  if(place.sketch)return 'GUIDE_WHEREABOUTS';
  if(!place.prospect||place.prospect.origin==='MANUAL')return 'MANUAL_SEARCH_AREA';
  return place.prospect.areaType??'UNCLASSIFIED';
}

/** Marker geometry in a 40×40 box, shared by the canvas images and the SVG twin. */
// Leave room for the left gear disc: its overlap is about half the previous
// footprint, while both discs remain inside the shared 40-unit image.
export const markerGeometry={plate:{cx:22,cy:16,r:16},art:{cx:22,cy:16.5,width:26,height:24},
  badge:{cx:33,cy:32,r:6},magnifier:{cx:30,cy:10,r:5.5,handle:[[26.1,13.9],[21.5,18.5]] as const}} as const;

/** Shared DOM/canvas framing: cliff landscapes cover the disc, including while
 * decoding; other artwork retains its inset white plate. */
export function markerArtworkGeometry(key:PlaceArtworkKey){
  const {plate,art}=markerGeometry;
  return placeArtworkPresentation[key].fillCircle
    ?{x:plate.cx-plate.r,y:plate.cy-plate.r,width:plate.r*2,height:plate.r*2,clipRadius:plate.r,background:'#84cbe1',fit:'xMidYMid slice'}
    :{x:art.cx-art.width/2,y:art.cy-art.height/2,width:art.width,height:art.height,clipRadius:plate.r-1.6,background:'#ffffff',fit:'xMidYMid meet'};
}

const gearImages=new Map<ProtectionGear,HTMLImageElement>();
const images=new Map<PlaceArtworkKey|'PARKING',HTMLImageElement>();
let loading:Promise<void>|undefined;
async function decodeArtwork(url:string) {
  const image=new Image();image.decoding='async';image.src=url;
  await image.decode();return image;
}
/** Decode every artwork once. Markers drawn before this resolves show the plate only. */
export function loadPlaceArtwork():Promise<void> {
  loading??=Promise.all([
    ...Object.entries(protectionGearPresentation).map(async ([key,value])=>{gearImages.set(key as ProtectionGear,await decodeArtwork(value.url));}),
    ...placeArtworkKeys.map(async key=>{images.set(key,await decodeArtwork(placeArtworkPresentation[key].url));}),
    (async()=>{images.set('PARKING',await decodeArtwork(parkingPinPresentation.url));})(),
  ]).then(()=>undefined,error=>{loading=undefined;throw error;});
  return loading;
}
export const placeArtworkLoaded=()=>images.size===placeArtworkKeys.length+1&&gearImages.size===Object.keys(protectionGearSvg).length;
/** Part of renderer image-cache keys, so plates drawn before decoding are replaced. */
export const artworkRevision=()=>placeArtworkLoaded()?'art':'plate';

/** Fit the artwork's aspect ratio inside the plate's art box. */
export function artworkBox(width:number,height:number) {
  const box=markerGeometry.art,scale=Math.min(box.width/width,box.height/height);
  const w=width*scale,h=height*scale;
  return {x:box.cx-w/2,y:box.cy-h/2,width:w,height:h};
}

/** Marker bitmaps are drawn at six times the 40-unit geometry and registered at pixel ratio 2 (120 CSS px), so they stay sharp up to the largest selected size. */
export const MARKER_IMAGE_PIXELS=240;
export const MARKER_IMAGE_CSS_PIXELS=MARKER_IMAGE_PIXELS/2;
export const MARKER_IMAGE_SCALE=MARKER_IMAGE_PIXELS/40;
/** Legend, filter, search-result and panel symbols share one size. Larger rows wrap labels on phones. */
export const LEGEND_SYMBOL_SIZE=64;
/**
 * Maps and legends draw the same 40-unit artwork at the same CSS size. Zooming
 * changes the geography, not the symbol's legibility. Selection adds 20%.
 */
export const MARKER_SIZE={regionZoom:11,region:LEGEND_SYMBOL_SIZE,detailZoom:18,detail:LEGEND_SYMBOL_SIZE,selectedScale:1.2} as const;
/** Size at a whole zoom level, for renderers that rebuild markers when it changes. */
export function markerDisplaySize(zoom:number,selected=false) {
  const {regionZoom,region,detailZoom,detail,selectedScale}=MARKER_SIZE;
  const t=Math.min(1,Math.max(0,(Math.round(zoom)-regionZoom)/(detailZoom-regionZoom)));
  return Math.round((region+(detail-region)*t)*(selected?selectedScale:1));
}

export function drawStageBadge(context:CanvasRenderingContext2D,badge:{color:string;glyph:string;ink:string}) {
  const {cx,cy,r}=markerGeometry.badge;
  context.save();context.shadowColor='transparent';
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);
  context.fillStyle=badge.color;context.fill();context.strokeStyle='#ffffff';context.lineWidth=1.8;context.stroke();
  context.fillStyle=badge.ink;context.font='bold 10px sans-serif';context.textAlign='center';context.textBaseline='middle';
  context.fillText(badge.glyph,cx,cy+.5);
  context.restore();
}

function drawMagnifier(context:CanvasRenderingContext2D) {
  const {cx,cy,r,handle}=markerGeometry.magnifier;
  context.save();context.lineCap='round';
  context.beginPath();context.moveTo(...handle[0]);context.lineTo(...handle[1]);
  context.strokeStyle='#ffffff';context.lineWidth=4.2;context.stroke();
  context.strokeStyle='#102a43';context.lineWidth=2.4;context.stroke();
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);
  context.fillStyle='rgba(255,255,255,.55)';context.fill();
  context.strokeStyle='#ffffff';context.lineWidth=3.6;context.stroke();
  context.strokeStyle='#102a43';context.lineWidth=2;context.stroke();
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
 * Before the SVG is decoded the pin's head is drawn plain, as place markers show their plate only.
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

/** 120×120 bitmap of the 40-unit geometry, used by MapLibre, Google 3D and Cesium. */
export function placeMarkerImage(key:PlaceArtworkKey,badge?:{color:string;glyph:string;ink:string}):ImageData {
  const context=markerCanvas();
  const presentation=placeArtworkPresentation[key],{cx,cy,r}=markerGeometry.plate,geometry=markerArtworkGeometry(key);
  context.save();
  context.shadowColor='rgba(16,42,67,.45)';context.shadowBlur=2.5;context.shadowOffsetY=1;
  context.beginPath();context.arc(cx,cy,r,0,Math.PI*2);context.fillStyle=geometry.background;context.fill();
  context.restore();
  const image=images.get(key);
  if(image){
    const box=presentation.fillCircle?geometry:artworkBox(image.naturalWidth||image.width,image.naturalHeight||image.height);
    context.save();context.beginPath();context.arc(cx,cy,geometry.clipRadius,0,Math.PI*2);context.clip();
    context.drawImage(image,box.x,box.y,box.width,box.height);context.restore();
  }
  context.beginPath();context.arc(cx,cy,r-1.25,0,Math.PI*2);
  context.strokeStyle=presentation.ring;context.lineWidth=2.5;context.stroke();
  if(presentation.magnifier)drawMagnifier(context);
  if(presentation.protectionGear){
    const gear=gearImages.get(presentation.protectionGear),g=protectionGearGeometry;
    if(gear)context.drawImage(gear,g.cx-g.width/2,g.cy-g.height/2,g.width,g.height);
  }
  if(badge&&key!=='CLIMBING_FACILITY'&&!key.startsWith('GYM_'))drawStageBadge(context,badge);
  return markerPixels(context);
}
