import {cliffSvg,quickdrawSvg,purpleCammingDeviceSvg} from './place-artwork-svg.js';

/** The supplied editable vectors, composed once. Nested SVGs retain their own
 * coordinate systems; the gear is drawn last, in front of the cliff. */
function layer(svg:string,x:number,y:number,width:number,height:number){
  return svg.replace(/<\?xml[^>]*\?>\s*/u,'').replace(/<svg\b[^>]*>/u,tag=>
    tag.replace(/\s(?:width|height)="[^"]*"/gu,'').replace(/>$/u,
      ` x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet">`));
}
function compose(gear:string){
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">${layer(cliffSvg,gear?0:4,0,32,40)}${gear}</svg>`;
}
export const ropedArtworkSvg={
  CLIFF:compose(''),
  SPORT_ROUTE:compose(layer(quickdrawSvg,18,3,22,35)),
  TRAD_ROUTE:compose(layer(purpleCammingDeviceSvg,18,3,22,35)),
  MIXED_ROUTE:compose(layer(quickdrawSvg,13,6,14,32)+layer(purpleCammingDeviceSvg,24,2,16,37)),
} as const;
export type RopedArtworkKey=keyof typeof ropedArtworkSvg;
/** Missing or unrecognised protection stays unclassified. Never infer gear from
 * a route's grade, bolt count, neighbours, or a partially loaded pitch list. */
export function ropedArtwork(protectionStyle:unknown):RopedArtworkKey{
  return protectionStyle==='SPORT'?'SPORT_ROUTE':protectionStyle==='TRAD'?'TRAD_ROUTE':protectionStyle==='MIXED'?'MIXED_ROUTE':'CLIFF';
}
