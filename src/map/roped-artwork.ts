import {cliffSvg as landscape} from './rock-art.js'

export const ropedArtworkSvg={CLIFF:landscape,SPORT_ROUTE:landscape,TRAD_ROUTE:landscape,MIXED_ROUTE:landscape} as const;
export type RopedArtworkKey=keyof typeof ropedArtworkSvg;
/** Missing protection stays unclassified. Never infer gear from grades or bolt counts. */
export function ropedArtwork(protectionStyle:unknown):RopedArtworkKey{
  return protectionStyle==='SPORT'?'SPORT_ROUTE':protectionStyle==='TRAD'?'TRAD_ROUTE':protectionStyle==='MIXED'?'MIXED_ROUTE':'CLIFF';
}
