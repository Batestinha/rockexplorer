import {DisciplineMixSchema,type DisciplineMix} from '@topomare/rockexplorer/map/discipline-mix'
import {useEffect, useMemo, useState} from 'react'
import type {Context} from '@rock/contract'
import {resolveAdministrativeAreas, locateAdministrativeAreas, type AdministrativeAssignment} from '@topomare/rockexplorer/map/administrative-areas'
import {anchor, explores, leadQuery, useExplorationSettings, wantsLeads, type SearchArea} from './exploration'
import {guideRegions} from './guide-regions'
import {groupPlaces, type AreaBranch, type LeadGroup} from './geography'
import {useRead, type PageData} from './records'

export type Visibility={hiddenKinds?:string[];hiddenStages?:string[]}
const none:SearchArea[]=[]
const noLeads:LeadGroup[]=[]

export function useSearchAreas(ctx:Context,enabled:boolean) {
  const settings=useExplorationSettings()
  const want=enabled && explores(ctx) && (settings.searchAreas || settings.bustedSearchAreas)
  const read=useRead<{areas:SearchArea[]}>(ctx,want ? '/development/v1/rockdev/search-areas?' +
    new URLSearchParams({busted:String(settings.bustedSearchAreas),completed:String(settings.closed)}) : null,{acrossRefresh:true})
  const areas=useMemo(()=>want ? (read.data?.areas??none).filter(area=>area.state==='BUSTED'?settings.bustedSearchAreas:settings.searchAreas):none,
    [want,read.data,settings.bustedSearchAreas,settings.searchAreas])
  return {...read,areas}
}

// The map and list read the same authorized outline. Only the lead service sees all matching lead coordinates.
export function useGeographicIndex(ctx:Context,page:PageData|undefined,query:string,visibility:Visibility,search:ReturnType<typeof useSearchAreas>) {
  const settings=useExplorationSettings()
  const params=new URLSearchParams(query)
  const bounds=params.get('bounds')
  const discovery=!!page && explores(ctx) && settings.focus!=='explore' && [...params.keys()].every(k=>k==='bounds'||k==='sort')
  const family=[settings.boulderLeads&&'boulder',settings.cliffLeads&&'cliff',settings.searchTerrain&&'terrain'].filter(Boolean).join(',')||'busted'
  const box=(bounds?.split(',')??['-180','-90','180','90']) as [string,string,string,string]
  const leadPath=discovery && wantsLeads(settings) ? '/development/v1/rockdev/leads/geography?'+leadQuery(settings,box,{family}):null
  const read=useRead<{groups:LeadGroup[]}>(ctx,leadPath,{acrossRefresh:true})
  const leads=leadPath?read.data?.groups??noLeads:noLeads
  const showPlaces=!explores(ctx)||settings.focus!=='discovery'||!discovery
  const {hiddenKinds,hiddenStages}=visibility
  const input=useMemo(()=>{
    if (!page) return
    const items=showPlaces?page.items.filter(row=>{
      if(hiddenKinds?.includes(row.kind))return false
      if(row.kind==='CLIMBING_FACILITY'||row.kind==='SEARCH_AREA')return true
      const stage=row.lifecycle&&row.lifecycle!=='SCOUTED'?row.lifecycle:'DEVELOPMENT_STARTED'
      return !hiddenStages?.includes(stage)
    }):[]
    // A root already includes its unlocated descendants. Never infer climbing from a rock kind.
    const mixes=new Map<string,DisciplineMix>()
    for(const row of items){
      const mix=DisciplineMixSchema.safeParse(row.details.disciplineMix).data
      if(mix)mixes.set(row.id,mix)
    }
    const points=new Map(items.flatMap(row=>!row.details?.administrative&&row.geometry?.type==='Point'?[[row.id,row.geometry.coordinates] as const]:[]))
    const areas=discovery?search.areas.filter(area=>{
      const at=anchor(area)
      if (bounds) {
        const [w,s,e,n]=bounds.split(',').map(Number) as [number,number,number,number]
        if (!at||at[1]<s||at[1]>n||!(w<=e?at[0]>=w&&at[0]<=e:at[0]>=w||at[0]<=e))return false
      }
      if(at)points.set('area:'+area.id,at)
      return true
    }):none
    const identities=new Map<string,{country:string|null;region:string|null}>(guideRegions(items))
    leads.forEach((g,i)=>identities.set('leads:'+i,g))
    return {items,mixes,points,identities,areas,leads,lang:ctx.lang}
  },[page,showPlaces,hiddenKinds,hiddenStages,discovery,search.areas,bounds,leads,ctx.lang])
  const [snapshot,setSnapshot]=useState<{input:typeof input;groups:AreaBranch[];failed:boolean}>()
  useEffect(()=>{
    if(!input)return
    let current=true
    const {points,identities,lang,items,areas,leads,mixes}=input
    Promise.allSettled([points.size?locateAdministrativeAreas(points,lang):[],identities.size?resolveAdministrativeAreas(identities,lang):[]]).then(parts=>{
      if(!current)return
      const locations=new Map<string,AdministrativeAssignment>()
      for(const part of parts)if(part.status==='fulfilled')for(const [id,value] of part.value)locations.set(id,value)
      setSnapshot({input,groups:groupPlaces(items,locations,lang,areas,leads,mixes),failed:parts.some(p=>p.status==='rejected')})
    })
    return ()=>{current=false}
  },[input])
  const current=snapshot?.input===input?snapshot:undefined
  return {groups:current?.groups,failed:current?.failed,leadPath,showPlaces,
    pending:read.loading||discovery&&search.loading,partial:read.failed||discovery&&search.failed,
    retry:()=>{read.retry();search.retry()}}
}
