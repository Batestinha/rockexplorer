import {CircleHelp, ListFilter, MapPin} from 'lucide-react'
import {DisciplineIcon} from './DisciplineIcon.js'
import {MixRing,ObjectIcon} from './ObjectIcon.js'
import {explorerTranslator} from './ExplorerProvider.js'
import {DISCIPLINES,DISCIPLINE_LABELS,mixSteps,type DisciplineMix} from './map/discipline-mix.js'
import {geographicMarkers} from './map/presentation-registry.js'
import {compactCount} from './map/group-artwork.js'

type Contents={outdoor:DisciplineMix;places:number;matches:number;gyms:number;leads:number;searches:number}
const labels={...DISCIPLINE_LABELS,climbs:'Climbs',places:'Places',matches:'Matches',gyms:'Gyms',leads:'Leads',searches:'Search areas'}
type Key=keyof typeof labels
type Metric={key:Key;count:number;label:string}

export function geographicSummary(branch:Contents,filtered:boolean,locale:string){
  const t=explorerTranslator(locale,key=>key)
  const metric=(key:Key,count:number):Metric[]=>count?[{key,count,label:t(labels[key])+' '+count.toLocaleString(locale)}]:[]
  // Mixed routes appear in both sport and trad. Only the catalogue can supply a unique total.
  const total=metric(filtered?'matches':'climbs',branch.matches)
  const disciplines=filtered?[]:DISCIPLINES.flatMap(d=>metric(d,branch.outdoor[d]??0))
  const places=total.length||disciplines.length?[]:metric('places',branch.places)
  const discovery=[...metric('gyms',branch.gyms),...metric('leads',branch.leads),...metric('searches',branch.searches)]
  const metrics=[...disciplines,...places,...discovery]
  // Keep the map to one number. Use the strongest available category if the total is absent.
  const fallback=disciplines.length?disciplines:metrics
  const primary=total[0]??fallback.reduce<Metric|undefined>((best,m)=>!best||m.count>best.count?m:best,undefined)
  return {metrics,primary,mix:disciplines.length?branch.outdoor:undefined,
    text:[...total,...metrics].map(m=>m.label).join(' · ')}
}

function MetricIcon({kind,mix}:{kind:Key;mix?:DisciplineMix|undefined}){
  switch(kind){
    case 'climbs':return mix?<svg width="24" height="24" viewBox="0 0 40 40"><MixRing steps={mixSteps(mix)} ring={{radius:14,width:10}}/></svg>:null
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

export function GeographicSymbol({level,flag,name,summary,compact=false}:{
  level:0|1;flag?:string|null;name:string;summary:ReturnType<typeof geographicSummary>;compact?:boolean
}){
  const {primary,mix}=summary
  return <span aria-hidden="true" className="geo-symbol" data-compact={compact}>
    <span className="geo-name">{geographicMarkers[level].flag&&flag&&<span className="geo-flag">{flag}</span>}<b>{name}</b></span>
    {primary&&<span data-metric={primary.key}>
      <MetricIcon kind={primary.key} mix={mix}/>{compactCount(primary.count)}
    </span>}
  </span>
}
