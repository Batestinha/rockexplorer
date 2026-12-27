import {DisciplineIcon} from './DisciplineIcon.js'

/** Only a recorded protection style identifies a roped discipline. */
export function RopedSymbol({protectionStyle,size=22}:{protectionStyle?:unknown;size?:number}){
  return protectionStyle==='SPORT'||protectionStyle==='TRAD'||protectionStyle==='MIXED'
    ?<DisciplineIcon discipline={protectionStyle} size={size}/>:null
}
