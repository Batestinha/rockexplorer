import {rockFace} from './rock-art.js';
import {crashPadSvg,purpleCammingDeviceSvg,quickdrawSvg} from './place-artwork-svg.js';

/** The protection gear badge is separate from the place's artwork and lifecycle. */
export type ProtectionGear='SPORT'|'TRAD'|'MIXED'|'BOULDER'|'BOULDER_ROPED';
/**
 * The protection glyphs, drawn without a plate: each is outlined around its own shape (`protectionGearOutlines`, dark
 * outside a white edge) so it reads on any artwork and map, and fitted into this box at the marker's lower left,
 * opposite the lifecycle badge. User, 2026-11-12: the old 17x14 white pill was illegible.
 */
export const protectionGearGeometry={cx:13.5,cy:24,width:24,height:26} as const;
export const protectionGearOutlines=[{color:'#263443',width:1.6},{color:'#ffffff',width:1.2}] as const;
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

// At list and map sizes the fine metalwork disappears. Keep the two offset
// carabiners, cam lobes and folding pad with wider strokes and open centres.
// Large standalone illustrations continue to use the original vectors.
const quickdrawMark = `<g stroke="#c51e25" stroke-width="2.6" stroke-linejoin="round" fill="white">
  <path d="M4.6 8.2 2 6.3Q.3 4.1 3.6 2.8L7.8 1.4Q11.4 1 10.1 4.5L8.3 8Q7 10 4.6 8.2Z"/>
  <path d="M7.4 15.8 10 17.7Q11.7 19.9 8.4 21.2L4.2 22.6Q.6 23 1.9 19.5L3.7 16Q5 14 7.4 15.8Z"/>
</g><path fill="#283443" d="M5 7h4l-2 10H3Z"/>`
const camMark = `<path fill="#492283" d="M4.5 7h3v11h-3zM1 12h10v2.5H1z"/>
<path fill="#7827bb" d="M1 9Q-1 2 4.5 0L6 8 7.5 0Q13 2 11 9Z"/>
<circle fill="#572095" cx="6" cy="20" r="4"/><circle fill="white" cx="6" cy="20" r="1.7"/>`
const padMark = `<path fill="#09588d" d="M0 13 4 0 23 3 20 17 10 22 0 17Z"/>
<path fill="#47b7fa" d="M3 11 6 3 20 5 17 14Z"/><path fill="#a2e1ff" d="M2 14 16 16 10 20Z"/>`
function mark(width:number,height:number,content:string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`
}
export const markerGearSvg:Record<ProtectionGear,string>={
  SPORT:mark(12,24,quickdrawMark),
  TRAD:mark(12,24,camMark),
  MIXED:mark(26,24,quickdrawMark+'<g transform="translate(14 0)">'+camMark+'</g>'),
  BOULDER:mark(24,22,padMark),
  BOULDER_ROPED:mark(32,24,'<g transform="translate(0 3) scale(.8)">'+padMark+'</g><g transform="translate(20 0)">'+quickdrawMark+'</g>')
}

export function gearBox(gear:ProtectionGear|undefined,ringedRock:boolean) {
  if(!ringedRock)return protectionGearGeometry
  return gear==='MIXED'?rockFace.mixedGear:rockFace.gear
}
