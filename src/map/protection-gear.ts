import {crashPadSvg,purpleCammingDeviceSvg,quickdrawSvg} from './place-artwork-svg.js';

/** The protection gear badge is separate from the place's artwork and lifecycle. */
export type ProtectionGear='SPORT'|'TRAD'|'MIXED'|'BOULDER'|'BOULDER_ROPED';
/** Every gear badge has the same wider footprint, including single symbols: a chip at the marker's lower left,
 * opposite the lifecycle badge, overlapping the disc's rim rather than covering its artwork. */
export const protectionGearGeometry={cx:8.5,cy:30.5,width:16.8,height:14} as const;
export const protectionGearBackground='#ffffff';
function layer(svg:string,x:number,y:number,width:number,height:number){
  return svg.replace(/<svg\b([^>]*)>/,(all,attrs:string)=>'<svg'+attrs
    .replace(/\s(?:x|y|width|height|preserveAspectRatio)="[^"]*"/g,'')+
    ` x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet">`);
}
const pad=crashPadSvg.replace(/<rect\b[^>]*width="1024"[^>]*fill="#000000"[^>]*\/>/,'');
const gear={
  SPORT:layer(quickdrawSvg,15,3,18,34),
  TRAD:layer(purpleCammingDeviceSvg,14,3,20,34),
  MIXED:`<path d="M24 3V37" stroke="#263443" stroke-width="1.5"/>
    ${layer(quickdrawSvg,5,4,17,32)}
    ${layer(purpleCammingDeviceSvg,26,4,17,32)}`,
  BOULDER:layer(pad,5,1,38,38),
  BOULDER_ROPED:`<path d="M24 3V37" stroke="#263443" stroke-width="1.5"/>
    ${layer(pad,1,7,24,26)}
    ${layer(quickdrawSvg,27,4,16,32)}`,
} satisfies Record<ProtectionGear,string>;
export const protectionGearSvg=Object.fromEntries(Object.entries(gear).map(([key,art])=>[key,
  `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="40" viewBox="0 0 48 40"><rect x=".8" y=".8" width="46.4" height="38.4" rx="18.8" fill="${protectionGearBackground}" stroke="#263443" stroke-width="1.6"/>${art}</svg>`
])) as Record<ProtectionGear,string>;
