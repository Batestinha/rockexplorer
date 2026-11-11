import {cliffSvg,quickdrawSvg,purpleCammingDeviceSvg} from './place-artwork-svg.js';

/** The supplied editable vectors, composed once. Nested SVGs retain their own
 * coordinate systems; the gear is drawn last, in front of the cliff. */
function layer(svg:string,x:number,y:number,width:number,height:number,fit='xMidYMid meet'){
  return svg.replace(/<\?xml[^>]*\?>\s*/u,'').replace(/<svg\b[^>]*>/u,tag=>
    tag.replace(/\s(?:width|height)="[^"]*"/gu,'').replace(/>$/u,
      ` x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="${fit}">`));
}
function compose(gear:string){
  // Crop the portrait landscape to cover the whole circle. Gear occupies almost
  // its full diameter, with a darker backdrop so the equipment leads the icon.
  const cliff=layer(cliffSvg,0,0,40,40,'xMidYMid slice');
  const backdrop=gear?`<defs><filter id="cliff-backdrop" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values=".25"/></filter></defs><g filter="url(#cliff-backdrop)">${cliff}</g><rect width="40" height="40" fill="#102a43" opacity=".24"/>`:cliff;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">${backdrop}${gear}</svg>`;
}
export const ropedArtworkSvg={
  CLIFF:compose(''),
  SPORT_ROUTE:compose(`<g transform="rotate(25 20 20)">${layer(quickdrawSvg,10,1,20,38)}</g>`),
  TRAD_ROUTE:compose(`<g transform="rotate(-25 20 20)">${layer(purpleCammingDeviceSvg,8,1,24,38)}</g>`),
  MIXED_ROUTE:compose(`<g transform="rotate(18 13 20)">${layer(quickdrawSvg,3,4,20,33)}</g><g transform="rotate(-18 27 20)">${layer(purpleCammingDeviceSvg,17,4,20,33)}</g>`),
} as const;
export type RopedArtworkKey=keyof typeof ropedArtworkSvg;
/** Missing or unrecognised protection stays unclassified. Never infer gear from
 * a route's grade, bolt count, neighbours, or a partially loaded pitch list. */
export function ropedArtwork(protectionStyle:unknown):RopedArtworkKey{
  return protectionStyle==='SPORT'?'SPORT_ROUTE':protectionStyle==='TRAD'?'TRAD_ROUTE':protectionStyle==='MIXED'?'MIXED_ROUTE':'CLIFF';
}
