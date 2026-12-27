import {badgeSlots} from './marker-badges.js'
import {useSyncExternalStore} from 'react';
import {MARKER_IMAGE_PIXELS,MARKER_IMAGE_SCALE} from './place-artwork.js';

/** How both apps draw an OBSOLETE record (user decision 2026-11-19): still shown, clearly marked, awaiting an update from
 * its producer. Never confusable with current geometry (full colour) or with an "Unverified" connector (dashed): an
 * obsolete line is grey and solid, an obsolete marker is faded and wears a grey clock badge, an obsolete outline is grey.
 * Children inherit nothing: each record is drawn obsolete only when it is obsolete itself. */
export const obsoletePresentation={color:'#7b8494',badge:'#5b6475',ink:'#ffffff',markerOpacity:0.5,lineOpacity:0.8,
  outlineOpacity:0.75,badgeScale:badgeSlots.status.r/40} as const;
export const OBSOLETE_BADGE_IMAGE='rockexplorer-obsolete-badge';

export function isObsolete(value:unknown):boolean{
  return Boolean(value&&typeof value==='object'&&'reason' in value);
}

/** The badge sits on the marker's upper left, in the same 80-unit box as the very-rough ring, so it scales with it. */
export function obsoleteBadgeImage():ImageData{
  const pixels=MARKER_IMAGE_PIXELS*2,canvas=document.createElement('canvas');canvas.width=pixels;canvas.height=pixels;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)throw new Error('Browser cannot draw place markers');
  context.scale(MARKER_IMAGE_SCALE,MARKER_IMAGE_SCALE);
  const {cx,cy,r}=badgeSlots.status;
  drawObsoleteBadge(context,20+cx,20+cy,r);
  const data=context.getImageData(0,0,pixels,pixels);
  return new ImageData(new Uint8ClampedArray(data.data),pixels,pixels);
}
export function drawObsoleteBadge(context:CanvasRenderingContext2D,x:number,y:number,radius:number){
  const {badge,ink}=obsoletePresentation;
  context.beginPath();context.arc(x,y,radius,0,Math.PI*2);context.fillStyle=badge;context.fill();
  context.lineWidth=radius*0.28;context.strokeStyle=ink;context.stroke();
  // A clock face: awaiting an update.
  context.lineWidth=radius*0.2;context.lineCap='round';
  context.beginPath();context.moveTo(x,y-radius*0.55);context.lineTo(x,y);context.lineTo(x+radius*0.42,y+radius*0.25);context.stroke();
}
export const obsoleteBadgeSvg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="${obsoletePresentation.badge}" stroke="${obsoletePresentation.ink}" stroke-width="2.2"/><path d="M10 5.6V10l3.4 2" fill="none" stroke="${obsoletePresentation.ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** "Show obsolete records": a per-device convenience, on by default. Obsolete records are never hidden by default;
 * a person may hide them to declutter. Storage can be unavailable (private windows): the default then holds. */
const STORAGE_KEY='rockexplorer.show-obsolete-records';
const listeners=new Set<()=>void>();
let current:boolean|undefined;
export function showObsoleteRecords():boolean{
  if(current!==undefined)return current;
  try{current=globalThis.localStorage?.getItem(STORAGE_KEY)!=='false';}catch{current=true;}
  return current;
}
export function setShowObsoleteRecords(show:boolean){
  current=show;
  try{if(show)globalThis.localStorage?.removeItem(STORAGE_KEY);else globalThis.localStorage?.setItem(STORAGE_KEY,'false');}catch{/* the choice holds for this page */}
  for(const listener of listeners)listener();
}
export function useShowObsoleteRecords():boolean{
  return useSyncExternalStore(listener=>{listeners.add(listener);return ()=>{listeners.delete(listener);};},showObsoleteRecords,()=>true);
}
/** Hidden only when the person chose to hide them. */
export function withoutObsoleteFeatures(collection:GeoJSON.FeatureCollection):GeoJSON.FeatureCollection{
  return collection.features.some(feature=>feature.properties?.obsolete===true)?
    {...collection,features:collection.features.filter(feature=>feature.properties?.obsolete!==true)}:collection;
}
