import {Map as MapIcon,Globe2} from 'lucide-react';
import {geographicMarkers} from './map/presentation-registry.js';

export function GeographicSymbol({level,flag}:{level:0|1;flag?:string|null|undefined}) {
  if(geographicMarkers[level].icon==='map')return <MapIcon size={18} aria-hidden/>;
  return flag?<span aria-hidden style={{fontFamily:'"Twemoji Country Flags","Apple Color Emoji","Noto Color Emoji",sans-serif',fontSize:20}}>{flag}</span>:<Globe2 size={18} aria-hidden/>;
}
