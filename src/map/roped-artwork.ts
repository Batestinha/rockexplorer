import {cliffSvg} from './place-artwork-svg.js';

// Mirror only the landscape so the sky is on the right; protection stays upright in its own badge.
const cliff=cliffSvg.replace(/<svg\b([^>]*)>/,(all,attrs:string)=>'<svg'+attrs
  .replace(/\s(?:x|y|width|height|preserveAspectRatio)="[^"]*"/g,'')+
  ' x="0" y="0" width="40" height="40" preserveAspectRatio="xMidYMid slice">');
const landscape=`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><g transform="translate(40 0) scale(-1 1)">${cliff}</g></svg>`;
export const ropedArtworkSvg={CLIFF:landscape,SPORT_ROUTE:landscape,TRAD_ROUTE:landscape,MIXED_ROUTE:landscape} as const;
export type RopedArtworkKey=keyof typeof ropedArtworkSvg;
/** Missing protection stays unclassified. Never infer gear from grades or bolt counts. */
export function ropedArtwork(protectionStyle:unknown):RopedArtworkKey{
  return protectionStyle==='SPORT'?'SPORT_ROUTE':protectionStyle==='TRAD'?'TRAD_ROUTE':protectionStyle==='MIXED'?'MIXED_ROUTE':'CLIFF';
}
