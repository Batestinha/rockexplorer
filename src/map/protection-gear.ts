import {crashPadSvg,purpleCammingDeviceSvg,quickdrawSvg} from './place-artwork-svg.js';

/** The protection gear badge is separate from the place's artwork and lifecycle. */
export type ProtectionGear='SPORT'|'TRAD'|'MIXED'|'BOULDER'|'BOULDER_ROPED';
/**
 * The protection glyphs, drawn without a plate: each is outlined around its own shape (`protectionGearOutlines`, dark
 * outside a white edge) so it reads on any artwork and map, and fitted into this box at the marker's lower left,
 * opposite the lifecycle badge. User, 2026-11-12: the old 17x14 white pill was illegible.
 */
export const protectionGearGeometry={cx:10.5,cy:29,width:21,height:22} as const;
export const protectionGearOutlines=[{color:'#263443',width:1.5},{color:'#ffffff',width:0.9}] as const;
/** Kept for applications that still draw a count pill in the gear's place. */
export const protectionGearBackground='#ffffff';
function layer(svg:string,x:number,y:number,width:number,height:number){
  return svg.replace(/<svg\b([^>]*)>/,(all,attrs:string)=>'<svg'+attrs
    .replace(/\s(?:x|y|width|height|preserveAspectRatio)="[^"]*"/g,'')+
    ` x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet">`);
}
const pad=crashPadSvg.replace(/<rect\b[^>]*width="1024"[^>]*fill="#000000"[^>]*\/>/,'');
/** Each gear's glyphs side by side in a box sized to them, so they fill the gear box when fitted. */
const gear={
  SPORT:{width:18,height:34,art:layer(quickdrawSvg,0,0,18,34)},
  TRAD:{width:20,height:34,art:layer(purpleCammingDeviceSvg,0,0,20,34)},
  MIXED:{width:34,height:34,art:`${layer(quickdrawSvg,0,0,17,34)}${layer(purpleCammingDeviceSvg,16,0,18,34)}`},
  BOULDER:{width:34,height:30,art:layer(pad,-6,-8,46,46)},
  BOULDER_ROPED:{width:40,height:34,art:`${layer(pad,-4,-2,30,30)}${layer(quickdrawSvg,23,0,17,34)}`},
} satisfies Record<ProtectionGear,{width:number;height:number;art:string}>;
export const protectionGearSvg=Object.fromEntries(Object.entries(gear).map(([key,{width,height,art}])=>[key,
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" overflow="hidden">${art}</svg>`
])) as Record<ProtectionGear,string>;
