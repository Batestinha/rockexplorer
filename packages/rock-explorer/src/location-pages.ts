import {treeLevel} from '@topomare/rockexplorer/climbing/explorer-tree'
import {byMatches,compareNames,matchesBySector} from '@topomare/rockexplorer/climbing/explorer-browse'
import {locateAdministrativeAreas,resolveAdministrativeAreas} from '@topomare/rockexplorer/map/administrative-areas'
import {readRoots} from './geography'
import {guideRegions} from './guide-regions'
import {levels,matchLocation,selectedLocations} from './location-filter'
import type {Item,PageData} from './records'

export async function locationsOf(rows:readonly Item[],lang?:string){
  const points=new Map(rows.flatMap(row=>!row.details?.administrative&&row.geometry?.type==='Point'?[[row.id,row.geometry.coordinates] as const]:[]))
  const guides=guideRegions(rows)
  const areas=await resolveAdministrativeAreas(guides,lang)
  // An unrelated saved point can need an uncached boundary file. Preserve
  // explicit identities and report incomplete results to the filter and view.
  if(points.size){
    try{
      for(const [id,area] of await locateAdministrativeAreas(points,lang))if(!guides.has(id))areas.set(id,area)
    }catch(error){
      if(!areas.size)throw error
      return {areas,incomplete:true}
    }
  }
  return {areas,incomplete:false}
}

// A few specific places are cheaper to read individually than the full
// catalogue. Use the owner's global ordering for relevance and custom sorts.
async function scopedRows(params:URLSearchParams,ids:Set<string>,get:(query:URLSearchParams)=>Promise<PageData>){
  if(params.has('within')||ids.size>4||ids.size>1&&(params.has('q')||params.has('sort')))return get(params)
  const rows=new Map<string,Item>()
  let first:PageData|undefined
  for(const id of ids){
    const query=new URLSearchParams(params)
    query.set('within',id)
    const page=await get(query)
    if(ids.size===1)return page
    first??=page
    if(first.revision!==page.revision)throw Error('Catalogue changed during location lookup')
    for(const row of page.items)rows.set(row.id,row)
  }
  return {items:[...rows.values()].sort((a,b)=>compareNames(a.name,b.name)||(a.id<b.id?-1:a.id>b.id?1:0)),revision:first?.revision}
}

// Use the existing authorized flat reader (including saved packs). Keep server
// order and apply the union before pagination, branch counts or sector grouping.
export async function loadLocations(path:string,read:(url:string)=>Promise<PageData>){
  const params=new URLSearchParams(path.split('?')[1])
  const ids=selectedLocations(params)
  const administrative=params.has('countries')||params.has('subdivisions')
  for(const key of [...levels,'parent','outline','group'])params.delete(key)
  params.set('mode','FLAT')
  params.set('offset','0')
  params.set('limit','1000')
  params.set('browse','true')
  const get=(query:URLSearchParams)=>readRoots('/v1/explorer/items?'+query,read)
  const page=administrative?await get(params):await scopedRows(params,ids,get)
  const known=new Map(page.items.map(row=>[row.id,row]))
  // A grade or search can omit every place above a match. Fetch only
  // missing ancestor kinds, never use these context rows as extra matches.
  const missing=new Map<string,string>()
  for(const row of page.items)for(const node of row.path??[]){
    if(!known.has(node.id))missing.set(node.id,node.kind)
  }
  for(const kind of new Set(missing.values())){
    const ancestors=await get(new URLSearchParams({kind,mode:'FLAT',browse:'true',limit:'1000',offset:'0',
      hideEmptyBoulders:params.get('hideEmptyBoulders')??'true'}))
    if(ancestors.revision!==page.revision)throw Error('Catalogue changed during location lookup')
    for(const row of ancestors.items)if(missing.has(row.id))known.set(row.id,row)
  }
  const roots=Array.from(known.values()).filter(row=>row.details?.administrative||!row.path?.length||row.path[0].id===row.id)
  const {areas,incomplete}=administrative?await locationsOf(roots):{areas:new Map(),incomplete:false}
  const items=page.items.filter(row=>matchLocation(row,ids,areas))
  // Keep only matches and their paths in memory while navigating the list.
  const context=new Map<string,Item>()
  for(const row of items){
    context.set(row.id,row)
    for(const node of row.path??[]){
      const ancestor=known.get(node.id)
      if(ancestor)context.set(node.id,ancestor)
    }
  }
  return {items,known:context,revision:page.revision,incomplete}
}

export type LocationData=Awaited<ReturnType<typeof loadLocations>>
export function locationPage(data:LocationData,path:string,all=false):PageData{
  const {items,known,revision}=data
  const [base,query]=path.split('?')
  const p=new URLSearchParams(query)
  const kind=p.get('kind')??undefined
  let rows=items,matches:number|undefined,unplaced:number|undefined
  if(p.get('outline')==='true'){
    const level=treeLevel(items,id=>known.get(id),{kind,parent:p.get('parent'),within:p.get('within'),
      filtered:true,search:!!p.get('q')?.trim(),hideEmpty:p.get('hideEmptyBoulders')==='true'})
    rows=level.items
    matches=level.matches
    unplaced=level.unplaced
  }else if(p.get('group')==='SECTOR'){
    const group=matchesBySector(items,kind)
    matches=group.matches
    let missing=group.unplaced
    rows=group.groups.flatMap(g=>{
      const row=known.get(g.id)
      if(!row){missing+=g.matches;return []}
      return [{...g,name:row.name,row}]
    }).sort(byMatches).map(({row,matches})=>({...row,details:{...row.details,matches}}))
    unplaced=missing
  }
  const offset=Number(p.get('offset'))||0,limit=Number(p.get('limit'))||100
  return {items:all||base.endsWith('/map')?rows:rows.slice(offset,offset+limit),total:rows.length,
    offset,limit,revision,matches,unplaced,unlocated:rows.filter(row=>!row.geometry).length}
}
