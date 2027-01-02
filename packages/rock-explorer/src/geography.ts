import {extent} from './cartography.ts'
import {browseScopes} from './guide-regions.ts'
import type { DisciplineMix, Discipline } from '@topomare/rockexplorer/map/discipline-mix'
import type { SearchArea } from './exploration'
import type { AdministrativeAreaRef, AdministrativeAssignment } from '@topomare/rockexplorer/map/administrative-areas'
import type { Item, PageData } from './records'

// Read only the top level, using one authorized snapshot. Grouping a partial
// page could split one country over several pages and understate its counts.
export async function readRoots(path:string, read:(url:string)=>Promise<PageData>) {
  const page = await read(path)
  if (page.offset!==0 || page.items.length>page.total || !page.items.length&&page.total) throw Error('Place list changed during paging')
  if (page.items.length === page.total) return page
  const items = [...page.items]
  const [base,query] = path.split('?')
  const params = new URLSearchParams(query)
  while (items.length < page.total) {
    params.set('offset',String(items.length))
    const part = await read(base+'?'+params)
    if (!part.items.length || items.length+part.items.length>page.total || part.offset !== items.length || part.revision !== page.revision || part.total !== page.total)
      throw Error('Place list changed during paging')
    items.push(...part.items)
  }
  return {...page,items}
}

export interface LeadGroup {
  country:string|null
  region:string|null
  kind:'terrain'|'boulder'|'cliff'
  count:number
}
type Frame=AdministrativeAreaRef['openBounds']
export type GeoTarget={country:string;area:AdministrativeAreaRef;listOnly?:boolean;frames?:Frame[]}
export interface AreaBranch {
  area:AdministrativeAreaRef|null
  country:string
  total:number
  places:number
  gyms:number
  searches:number
  leads:number
  areas:SearchArea[]
  id:string
  name:string | null
  outdoor:Record<Exclude<Discipline,'DWS'>,number>&{DWS?:number}
  matches:number
  scopes?:Map<string,NonNullable<Item['details']['administrativeScopes']>>
  items:Item[]
  children:AreaBranch[]
}

// Entering an administrative group is a camera operation. Use only visible
// branch records. The owner can supply descendant bounds without a parent pin.
export function branchTarget(branch:AreaBranch):GeoTarget{
  const area=branch.area!
  const target={area,country:branch.country}
  if(branch.children.some(child=>child.area))return target
  const frames:Frame[]=[]
  for(const group of [branch,...branch.children]){
    for(const item of group.items){
      if(item.lifecycle==='ARCHIVED'||item.lifecycle==='BUSTED')continue
      const scopes=group.scopes?.get(item.id)
      const boxes=scopes?scopes.map(s=>({box:s.bounds,mixed:(s.members?.length??0)>1})):
        [{box:extent([item]),mixed:item.details.administrative?.status==='MIXED'}]
      for(const {box,mixed} of boxes)if(box&&box.every(Number.isFinite)){
        const [w,s,e,n]=area.openBounds
        // A shared record may span several administrative groups.
        if(mixed&&
           (box[0]>e||box[2]<w||box[3]<s||box[1]>n))continue
        frames.push(box)
      }
    }
    for(const search of group.areas)if(search.location){
      const [x,y]=search.location.coordinates
      frames.push([x,y,x,y])
    }
  }
  if(!frames.length)return {...target,listOnly:branch.total>0&&!branch.leads&&!branch.searches}
  return {...target,frames}
}

// When the detail threshold cannot fit distant clusters, land on a real
// member instead of the empty space between them. Keep catalogue ordering.
export function landingBounds(target:GeoTarget,fits:(box:Frame)=>boolean):Frame{
  const {frames,area}=target
  if(!frames?.length)return area.openBounds
  const union=frames.reduce<Frame>(([w,s,e,n],box)=>[
    Math.min(w,box[0]),Math.min(s,box[1]),Math.max(e,box[2]),Math.max(n,box[3])
  ],frames[0])
  if(frames.length===1||fits(union))return union
  return frames.find(fits)??frames[0]
}

// Countries open by fit, with at least one full zoom level for subdivisions.
// Every subdivision opens together, independent of the screen and active filters.
export const SUBDIVISION_OPEN_ZOOM=8
export const LAST_COUNTRY_OPEN_ZOOM=SUBDIVISION_OPEN_ZOOM-1
export type GeographicPin={branch:AreaBranch;zoom:number}

export function geographicPins(groups:AreaBranch[],zoom:number,countryFit:(area:AdministrativeAreaRef)=>number) {
  const pins:GeographicPin[]=[]
  if(zoom>=SUBDIVISION_OPEN_ZOOM)return pins
  for(const country of groups){
    if(!country.area)continue
    const children=country.children.filter(child=>child.area)
    // Keep a country with no known subdivision reachable until the detail view.
    const start=children.length?Math.min(countryFit(country.area),LAST_COUNTRY_OPEN_ZOOM):SUBDIVISION_OPEN_ZOOM
    if(zoom<start)pins.push({branch:country,zoom:start})
    else for(const child of children)pins.push({branch:child,zoom:SUBDIVISION_OPEN_ZOOM})
  }
  return pins
}

// The geographic levels belong to navigation only. A climbing region stays
// intact, even when its children extend across a boundary.
export function groupPlaces(items:Item[], locations:ReadonlyMap<string,AdministrativeAssignment>, language:string,
  areas:readonly SearchArea[]=[], leads:readonly LeadGroup[]=[], mixes:ReadonlyMap<string,DisciplineMix>=new Map()) {
  const countries:AreaBranch[] = []
  const byId = new Map<string,AreaBranch>()
  function branch(rows:AreaBranch[],area:AdministrativeAreaRef|null, parent?:AreaBranch) {
    const id=area?.id ?? (parent ? parent.id+'/unknown':'unknown')
    let entry = byId.get(id)
    if (!entry) {
      entry = {id,name:area?.name??null,area,country:parent?.id??id,matches:0,items:[],children:[],
        outdoor:{BOULDERING:0,SPORT:0,TRAD:0,UNKNOWN:0},total:0,places:0,gyms:0,searches:0,leads:0,areas:[]}
      rows.push(entry)
      byId.set(id,entry)
    }
    return entry
  }
  function include(key:string|undefined,kind:'places'|'gyms'|'searches'|'leads',count=1,matches=0,
    mix?:DisciplineMix,visited=new Set<string>(),counted=new Set<string>()) {
    const at = key===undefined?undefined:locations.get(key)
    const country = branch(countries,at?.country??null)
    const leaf = at ? branch(country.children,at.region,country) : country
    for (const row of leaf===country?[country]:[country,leaf]) {
      if(visited.has(row.id))continue
      visited.add(row.id)
      if(kind==='places'&&mix)for(const d of Object.keys(mix) as Discipline[])row.outdoor[d]=(row.outdoor[d]??0)+(mix[d]??0)
      row.matches+=matches
      if(counted.has(row.id))continue
      counted.add(row.id)
      row.total+=count
      row[kind]+=count
    }
    return leaf
  }
  const seen=new Set<string>()
  for (const row of items) {
    if(seen.has(row.id))continue
    seen.add(row.id)
    const category=row.kind==='CLIMBING_FACILITY'?'gyms':row.kind==='SEARCH_AREA'?'searches':'places'
    // Distinct decisions contribute distinct climbs, even when both refer
    // to the same country. Each root itself appears only once per branch.
    const counted=new Set<string>()
    for(const {scope,keys} of browseScopes(row)){
      const visited=new Set<string>()
      for(const key of keys.length?keys:[undefined]){
        const leaf=include(key,category,1,scope?.matches??row.details.matches??0,
          scope?.mix??mixes.get(row.id),visited,counted)
        if(leaf.items.at(-1)!==row)leaf.items.push(row)
        if(scope){
          const scopes=leaf.scopes??=new Map()
          const parts=scopes.get(row.id)??[]
          if(parts.at(-1)!==scope)parts.push(scope)
          scopes.set(row.id,parts)
        }
      }
    }
  }
  for (const area of areas) if (!seen.has(area.id)) {
    seen.add(area.id)
    include('area:'+area.id,'searches').areas.push(area)
  }
  leads.forEach((g,i)=>include('leads:'+i,'leads',g.count))
  const collator = new Intl.Collator(language,{numeric:true,sensitivity:'base'})
  const order = (a:AreaBranch,b:AreaBranch) => Number(!a.name)-Number(!b.name) ||
    collator.compare(a.name ?? '',b.name ?? '') || a.id.localeCompare(b.id)
  for (const country of countries) country.children.sort(order)
  return countries.sort(order)
}

/** ISO 3166 alpha-2 to a pair of regional indicator characters. */
export function countryFlag(id:string) {
  const code = /^country:([A-Z]{2})$/.exec(id)?.[1]
  if (!code) return null
  return String.fromCodePoint(...Array.from(code, letter=>0x1f1e6 + letter.charCodeAt(0) - 65))
}

// Mixed coverage repeats navigation paths, never the number of results.
export function geographicTotal(groups:AreaBranch[]){
  const ids=new Set<string>()
  let total=0
  for(const country of groups){
    total+=country.total
    const local=new Set<string>()
    for(const branch of [country,...country.children])for(const row of branch.items){
      if(local.has(row.id))continue
      local.add(row.id)
      if(ids.has(row.id))total--
      ids.add(row.id)
    }
  }
  return total
}

// A selected child can share a root with branches in other countries.
// Reveal the closest decision on its path, even when it is UNKNOWN.
export function selectedBranch(groups:AreaBranch[],path:string[]){
  let best:AreaBranch|undefined,depth=-2
  for(const country of groups)for(const leaf of country.children.length?country.children:[country]){
    for(const row of leaf.items){
      if(!path.includes(row.id))continue
      const scopes=leaf.scopes?.get(row.id)
      if(!scopes&&!best)best=leaf
      for(const scope of scopes??[]){
        const position=scope.recordId===null?-1:path.indexOf(scope.recordId)
        if(scope.recordId!==null&&position===-1)continue
        if(position>depth){depth=position;best=leaf}
      }
    }
  }
  return best
}
