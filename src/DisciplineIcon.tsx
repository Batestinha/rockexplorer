import {artworkUrl} from './map/place-artwork.js'
import {compactGearSvg,protectionGearSvg,type ProtectionGear} from './map/protection-gear.js'
import type {Discipline} from './map/discipline-mix.js'

const gear = {BOULDERING:'BOULDER',SPORT:'SPORT',TRAD:'TRAD',MIXED:'MIXED'} as const satisfies Record<Exclude<Discipline,'UNKNOWN'>|'MIXED',ProtectionGear>
const icons = Object.fromEntries(Object.values(gear).map(key=>[key,{
  compact:artworkUrl(compactGearSvg[key]),large:artworkUrl(protectionGearSvg[key])
}])) as Record<typeof gear[keyof typeof gear],{compact:string;large:string}>

/** Decorative companion to an explicit discipline label. A rock kind never implies a discipline. */
export function DisciplineIcon({discipline,size=22}:{discipline:Discipline|'MIXED';size?:number}){
  if(discipline==='UNKNOWN')return null
  const image=icons[gear[discipline]]
  return <svg aria-hidden="true" data-discipline-icon={discipline} width={size} height={size} viewBox="0 0 24 24"
    style={{display:'inline-block',verticalAlign:'middle',flex:'none',filter:'drop-shadow(0 0 1px #fff)'}}>
    <image href={size>56?image.large:image.compact} x="0" y="0" width="24" height="24" preserveAspectRatio="xMidYMid meet"/>
  </svg>
}
