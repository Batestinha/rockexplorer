import type {Item,Translate} from './records'
import type {AdministrativeAssignment} from '@topomare/rockexplorer/map/administrative-areas'

import {browseScopes,memberKeys} from './guide-regions.ts'

export const levels=['countries','subdivisions','regions','areas','sectors'] as const
export type Level=typeof levels[number]
export const titles=(t:Translate)=>({
  countries:t('Countries','Países'),subdivisions:t('Subdivisions','Subdivisões'),
  regions:t('Regions','Regiões'),areas:t('Areas','Áreas'),sectors:t('Sectors','Setores')
})
export type LocationOption={id:string;name:string;context:string}
export function selectedIds(params:URLSearchParams,level:Level):string[]{
  const value=params.get(level)
  if(!value)return []
  try{
    const ids:unknown=JSON.parse(value)
    return Array.isArray(ids)?[...new Set(ids.filter((v):v is string=>typeof v==='string'&&!!v))]:[]
  }catch{return []}
}
export function locationOptions(items:readonly Item[],assignments:ReadonlyMap<string,AdministrativeAssignment>,lang:string,level:Level){
  const options=new Map<string,LocationOption>()
  for(const row of items){
    const path=(row.path??[]).filter(n=>n.id!==row.id)
    const fallback=path[0]?.id??row.id
    const keys=level==='countries'||level==='subdivisions'
      ?browseScopes(row,fallback).flatMap(s=>s.keys):memberKeys(row,fallback)
    const parents=keys.flatMap(key=>assignments.get(key)??[])
    if(level==='countries'){
      for(const at of parents)options.set(at.country.id,{id:at.country.id,name:at.country.name,context:''})
    }else if(level==='subdivisions'){
      for(const at of parents)if(at.region)options.set(at.region.id,{id:at.region.id,name:at.region.name,context:at.country.name})
    }else{
      const context=[parents.map(at=>[at.country.name,at.region?.name].filter(Boolean).join(' › ')).join(' / '),...path.map(n=>n.name)].filter(Boolean).join(' › ')
      options.set(row.id,{id:row.id,name:row.name,context})
    }
  }
  const order=new Intl.Collator(lang,{numeric:true,sensitivity:'base'})
  const rows=[...options.values()].sort((a,b)=>order.compare(a.name,b.name)||order.compare(a.context,b.context)||a.id.localeCompare(b.id))
  return rows.map((row,i)=>{
    const duplicate=[rows[i-1],rows[i+1]].some(other=>other&&order.compare(other.name,row.name)===0)
    if(!duplicate||!row.context)return {...row,label:row.name}
    // Use the nearest distinguishing parent on the chip, keeping the full
    // breadcrumb in the picker and its accessible name.
    const parents=row.context.split(' › ')
    let suffix=parents.pop()!
    while(parents.length&&rows.some(r=>r!==row&&r.name===row.name&&r.context.endsWith(suffix))){
      suffix=parents.pop()+' › '+suffix
    }
    return {...row,label:row.name+' · '+suffix}
  })
}

export function selectedLocations(params:URLSearchParams){
  return new Set(levels.flatMap(level=>selectedIds(params,level)))
}

// Inherit the same administrative parent as the root in the map and list.
// In particular an unlocated sector can belong to a reviewed guide region.
export function matchLocation(row:Item,ids:ReadonlySet<string>,areas:ReadonlyMap<string,AdministrativeAssignment>){
  if(ids.has(row.id)||row.path?.some(n=>ids.has(n.id))||row.parentId&&ids.has(row.parentId))return true
  const root=row.path?.[0]?.id??row.parentId??row.id
  return memberKeys(row,root).some(key=>{
    const area=areas.get(key)??(!row.details?.administrative?areas.get(row.id):undefined)
    return !!area&&(ids.has(area.country.id)||!!area.region&&ids.has(area.region.id))
  })
}
