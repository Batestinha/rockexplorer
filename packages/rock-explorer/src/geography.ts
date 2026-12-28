import type { AdministrativeAssignment } from '@topomare/rockexplorer/map/administrative-areas'
import type { Item, PageData } from './records'

// Read only the top level, using one authorized snapshot. Grouping a partial
// page could split one country over several pages and understate its counts.
export async function readRoots(path:string, read:(url:string)=>Promise<PageData>) {
  const page = await read(path)
  if (page.items.length === page.total) return page
  const items = [...page.items]
  const [base,query] = path.split('?')
  const params = new URLSearchParams(query)
  while (items.length < page.total) {
    params.set('offset',String(items.length))
    const part = await read(base+'?'+params)
    if (!part.items.length || part.offset !== items.length || part.revision !== page.revision || part.total !== page.total)
      throw Error('Place list changed during paging')
    items.push(...part.items)
  }
  return {...page,items}
}

export interface AreaBranch {
  id:string
  name:string | null
  matches:number
  items:Item[]
  children:AreaBranch[]
}

// The geographic levels belong to navigation only. A climbing region stays
// intact, even when its children extend across a boundary.
export function groupPlaces(items:Item[], locations:ReadonlyMap<string,AdministrativeAssignment>, language:string) {
  const countries:AreaBranch[] = []
  const byId = new Map<string,AreaBranch>()
  function branch(rows:AreaBranch[],id:string,name:string|null) {
    let entry = byId.get(id)
    if (!entry) {
      entry = {id,name,matches:0,items:[],children:[]}
      rows.push(entry)
      byId.set(id,entry)
    }
    return entry
  }
  for (const item of items) {
    const at = locations.get(item.id)
    const country = branch(countries,at?.country.id ?? 'unknown',at?.country.name ?? null)
    const count = item.details.matches ?? 0
    country.matches += count
    if (!at) {
      country.items.push(item)
      continue
    }
    const division = branch(country.children,at.region?.id ?? country.id+'/unknown',at.region?.name ?? null)
    division.items.push(item)
    division.matches += count
  }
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
