import {badgeBleed} from './map/marker-badges.js'
import type {ReactNode} from 'react'
import {PlaceArtworkSymbol} from './PlaceArtworkSymbol.js'
import {ParkingPinSymbol, PlaceSymbol} from './PlaceSymbol.js'
import {leadKey,isLeadArtwork} from './map/lead-artwork.js'
import {flagPath} from './map/pictograms.js'
import {DISCIPLINES, DISCIPLINE_COLORS, DisciplineMixSchema, mixSteps, mixTotal, type DisciplineMix} from './map/discipline-mix.js'
import {rockFace} from './map/rock-art.js'
import type {PlaceArtworkKey} from './map/place-artwork.js'

export const iconSizes={inline:16,type:18,row:24,heading:32,legend:44} as const
export type IconContext=keyof typeof iconSizes
export type ObjectRole='place'|'lead'|'search'
export type ObjectIconProps={
  kind:string; context?:IconContext; size?:number; role?:ObjectRole; target?:string|null|undefined
  protectionStyle?:unknown; facility?:unknown; artwork?:PlaceArtworkKey|undefined
  areaType?:string|null|undefined; busted?:boolean; mix?:unknown; lang?:string|undefined
}
export {leadKey} from './map/lead-artwork.js'
function Mix({mix,lang}:{mix:DisciplineMix;lang?:string|undefined}){
  const steps=mixSteps(mix)
  const labels=lang?.startsWith('pt')?['Bloco','Desportiva','Clássica','Proteção desconhecida','Psicobloc']:['Bouldering','Sport','Trad','Protection unknown','Deep-water solo']
  const description=DISCIPLINES.map((d,i)=>mix[d]?labels[i]+' '+mix[d]:null).filter(Boolean).join(', ')
  return <svg viewBox="0 0 40 40" data-mix={DISCIPLINES.filter(d=>d!=='DWS'||steps.DWS).map(d=>steps[d]).join('/')} role="img" aria-label={description}
    style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}} fill="none">
    <title>{description}</title>
    <MixRing steps={steps}/>
  </svg>
}

/** Map keys already carry rounded shares. Never round those a second time. */
export function MixRing({steps,ring=rockFace.ring}:{steps:DisciplineMix;ring?:{radius:number;width:number}}){
  const total=mixTotal(steps)
  if(!total)return null
  let cursor=0
  return <g fill="none" data-ring={DISCIPLINES.filter(d=>d!=='DWS'||steps.DWS).map(d=>steps[d]).join('/')}>
    <circle cx="20" cy="20" r={ring.radius} stroke="#253849" strokeWidth={ring.width+1.9}/>
    <circle cx="20" cy="20" r={ring.radius} stroke="white" strokeWidth={ring.width+1.2}/>
    {DISCIPLINES.map(d=>{
      const at=cursor
      cursor+=steps[d]??0
      return steps[d]?<circle key={d} cx="20" cy="20" r={ring.radius} pathLength={total} transform="rotate(-90 20 20)"
        stroke={DISCIPLINE_COLORS[d]} strokeWidth={ring.width} strokeDasharray={steps[d]+' '+total} strokeDashoffset={-at}/>:null
    })}
  </g>
}

function leadFace({kind,role,target,areaType,artwork}:ObjectIconProps){
  if(role==='lead'||kind==='LEAD')return artwork&&isLeadArtwork(artwork)?artwork:leadKey(target??kind,areaType)
}
function SymbolArt({kind,role,target,busted=false,ringedFace}:ObjectIconProps & {ringedFace:boolean}):ReactNode {
  if((role==='search'||kind==='SEARCH_AREA')&&!target)return <svg viewBox="0 0 24 24" aria-hidden="true" stroke="#334155" strokeWidth="2.5" strokeLinecap="round"><path d="M15 15 22 22"/><circle cx="10" cy="10" r="8" fill="white"/></svg>
  if(role==='search'||kind==='SEARCH_AREA')return <PlaceArtworkSymbol artwork={target==='CLIFF'||target==='CLIFFS'?'CLIFF_SEARCH_AREA':'BOULDER_SEARCH_AREA'} busted={busted}/>
  if(kind==='PARKING')return <ParkingPinSymbol/>
  if(kind==='BOULDER'||kind==='CLIFF'||kind==='CLIMBING_FACILITY'||kind==='ROUTE'){
    if(kind==='ROUTE')return <><PlaceArtworkSymbol artwork="CLIFF"/>{lineGlyph()}</>
    return <PlaceArtworkSymbol artwork={kind} ringedFace={ringedFace}/>
  }
  if(kind==='PROBLEM')return <><PlaceArtworkSymbol artwork="BOULDER"/>{lineGlyph()}</>
  function lineGlyph(){return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      {['#182638','#fff4c4'].map((stroke,i)=><path key={stroke} d="M9 19l4-6-3-3 5-6" stroke={stroke} strokeWidth={i?2:4}/>)}
    </svg>}
  if(kind==='APPROACH'||kind==='PATH_SEGMENT'||kind==='PATH'||kind==='AUTHORED_TRAIL'||kind==='TRAIL'||kind==='MARK'||kind==='PITCH'||kind==='CLIMB'){
    const pitch=kind==='PITCH'||kind==='CLIMB'
    return <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      {kind==='MARK'?<path d={flagPath} fill="#5555c5" stroke="#262774" strokeWidth="1.5"/>:
      kind==='APPROACH'?<g fill="#ae6418" stroke="#71390d" strokeWidth=".8"><path d="M4 3h7v7l3 3 6 1 1 4H3l1-8Z"/><path d="M3 20h18v2h-4v-1h-2v1h-4v-1H8v1H3Z"/><path stroke="white" strokeWidth="1.5" d="M9 7h3m-3 3h3m-1 3 2-1"/></g>:
      <g stroke={pitch?'#a56535':'#b16b17'} strokeWidth="2.6">
        <path d={pitch?'M7 19 14 12 10 9 17 4':'M5 18C18 23 23 12 12 12S3 2 18 5'}/>
        <circle cx={pitch?7:5} cy={pitch?19:18} r="2.6" fill="white"/><circle cx={pitch?17:18} cy={pitch?4:5} r="2.6" fill="white"/>
      </g>}
    </svg>
  }
  return <PlaceSymbol kind={kind==='REGION'||kind==='AREA'||kind==='SECTOR'?kind:'PLACE'} badge={false}/>
}

/** Decorative identity next to a localized name. Only a supplied, nonempty
 * owner mix contributes additional accessible information. */
export function ObjectIcon(props:ObjectIconProps){
  const {kind,context='row',size=iconSizes[context]}=props
  const lead=leadFace(props)
  const extent=lead&&lead!=='LEAD'?size*(1+badgeBleed/40):size
  // MapLibre serializes nested feature properties in hit results.
  let value=props.mix
  if(typeof value==='string'){
    try{value=JSON.parse(value)}catch{value=undefined}
  }
  const mix=value && (!props.role || props.role==='place') && ['REGION','AREA','SECTOR','CLIFF','BOULDER','CLIMBING_FACILITY'].includes(kind)
    ?DisciplineMixSchema.safeParse(value).data:undefined
  const ring=mix && mixTotal(mix)>0
  return <span data-rock-icon={kind} data-context={context}
    style={{display:'inline-block',position:'relative',width:extent,height:extent,flex:'0 0 auto',verticalAlign:'middle',lineHeight:0}}>
    <span aria-hidden="true" className="rock-object-art" style={{position:'absolute',inset:0}}>
      {lead?<PlaceArtworkSymbol artwork={lead} busted={!!props.busted}/>:<SymbolArt {...props} ringedFace={!!ring}/>}
    </span>
    {ring&&<Mix mix={mix} lang={props.lang}/>}
  </span>
}
