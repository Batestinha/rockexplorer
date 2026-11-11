import {crashPadSvg,purpleCammingDeviceSvg,quickdrawSvg} from './place-artwork-svg.js';

/** The protection gear badge is separate from the place's artwork and lifecycle. */
export type ProtectionGear='SPORT'|'TRAD'|'MIXED'|'BOULDER';
export const protectionGearGeometry={cx:10.5,cy:25,r:10} as const;
function layer(svg:string,x:number,y:number,width:number,height:number){
  return svg.replace(/<svg\b([^>]*)>/,(all,attrs:string)=>'<svg'+attrs
    .replace(/\s(?:x|y|width|height|preserveAspectRatio)="[^"]*"/g,'')+
    ` x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet">`);
}
const pad=crashPadSvg.replace(/<rect\b[^>]*width="1024"[^>]*fill="#000000"[^>]*\/>/,'');
const gear={
  SPORT:layer(quickdrawSvg,11,3,18,34),
  TRAD:layer(purpleCammingDeviceSvg,10,3,20,34),
  MIXED:`<path d="M7 33L33 7" stroke="#263443" stroke-width="1.5"/>
    <g transform="rotate(45 13 13)">${layer(quickdrawSvg,8,1,10,24)}</g>
    <g transform="rotate(45 27 27)">${layer(purpleCammingDeviceSvg,21,15,12,24)}</g>`,
  BOULDER:layer(pad,1,1,38,38),
} satisfies Record<ProtectionGear,string>;
export const protectionGearSvg=Object.fromEntries(Object.entries(gear).map(([key,art])=>[key,
  `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18.8" fill="#fff7df" stroke="#263443" stroke-width="1.6"/>${art}</svg>`
])) as Record<ProtectionGear,string>;
