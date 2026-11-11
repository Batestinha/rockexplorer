import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js';
import {ropedArtwork} from './map/roped-artwork.js';
import {LEGEND_SYMBOL_SIZE} from './map/place-artwork.js';

/** Decorative twin of the map artwork. Keep the protection text beside it. */
export function RopedSymbol({protectionStyle,size=LEGEND_SYMBOL_SIZE}:{protectionStyle?:unknown;size?:number}){
  return <PlaceArtworkSymbol artwork={ropedArtwork(protectionStyle)} size={size}/>;
}
