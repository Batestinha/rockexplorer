import {CircleHelp, ListFilter, MapPin} from 'lucide-react'
import {DisciplineIcon} from './DisciplineIcon.js'
import {ObjectIcon} from './ObjectIcon.js'
import {explorerTranslator} from './ExplorerProvider.js'
import {DISCIPLINES,DISCIPLINE_LABELS,type DisciplineMix} from './map/discipline-mix.js'
import {geographicMarkers} from './map/presentation-registry.js'
import {compactCount} from './map/group-artwork.js'

type Contents={outdoor:DisciplineMix;places:number;matches:number;gyms:number;leads:number;searches:number}
const labels={...DISCIPLINE_LABELS,places:'Places',matches:'Matches',gyms:'Gyms',leads:'Leads',searches:'Search areas'}
type Key=keyof typeof labels
type Metric={key:Key;count:number;label:string}

// Preserve registry order for ties. Sport and trad overlap, so never add them into a climb total.
function largest(metrics:Metric[]){
  return metrics.reduce<Metric[]>((best,m)=>!best[0]||m.count>best[0].count?[m]:best,[])
}
export function geographicSummary(branch:Contents,filtered:boolean,locale:string){
  const t=explorerTranslator(locale,key=>key)
  const metric=(key:Key,count:number):Metric[]=>count?[{key,count,label:t(labels[key])+' '+count.toLocaleString(locale)}]:[]
  const climbing=filtered?metric('matches',branch.matches):DISCIPLINES.flatMap(d=>metric(d,branch.outdoor[d]))
  if(!climbing.length)climbing.push(...metric('places',branch.places))
  const discovery=[...metric('gyms',branch.gyms),...metric('leads',branch.leads),...metric('searches',branch.searches)]
  const all=[...climbing,...discovery]
  const short=[...largest(climbing),...largest(discovery)]
  return {rows:all.length<=3?[all]:[climbing,discovery].filter(row=>row.length),
    short:short.length<all.length?[short]:undefined,text:all.map(m=>m.label).join(' · ')}
}

function MetricIcon({kind}:{kind:Key}){
  switch(kind){
    case 'places':return <MapPin size={15}/>
    case 'matches':return <ListFilter size={15}/>
    case 'UNKNOWN':return <CircleHelp size={15} color="#909ca9"/>
    case 'gyms':return <ObjectIcon kind="CLIMBING_FACILITY" size={17}/>
    case 'leads':return <ObjectIcon kind="LEAD" size={17}/>
    case 'searches':return <ObjectIcon kind="SEARCH_AREA" size={16}/>
    default:return <DisciplineIcon discipline={kind} size={17}/>
  }
}

export function GeographicMetrics({metrics,locale}:{metrics:Metric[];locale?:string}){
  return <span className="geo-metrics">
    {metrics.map(m=><span key={m.key} data-metric={m.key} title={m.label}>
      <MetricIcon kind={m.key}/>{locale?m.count.toLocaleString(locale):compactCount(m.count)}
    </span>)}
  </span>
}

export function GeographicSymbol({level,flag,name,rows,compact=false}:{
  level:0|1;flag?:string|null;name:string;rows:Metric[][];compact?:boolean
}){
  return <span aria-hidden="true" className="geo-symbol" data-compact={compact}>
    <span className="geo-name">{geographicMarkers[level].flag&&flag&&<span className="geo-flag">{flag}</span>}<b>{name}</b></span>
    {rows.map((row,i)=><GeographicMetrics key={i} metrics={row}/>)}
  </span>
}
