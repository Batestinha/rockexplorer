import {addScope,foldedScopes,type AdministrativeScope} from './explorer-administration.js'
import {compareNames, isMachinePlace, openingGroup, OPENING_GROUPS, placeNotKnown, type BrowseNode} from './explorer-browse.js'

type TreeItem = BrowseNode & {path?: readonly BrowseNode[]; parentId?: string | null; details?: Record<string,unknown>; hasProblems?: boolean}
type Options = {search?: boolean; parent?: string | null | undefined; within?: string | null | undefined; filtered: boolean; hideEmpty: boolean; kind?: string | undefined}

// Do not promote a routing dependency to an independent arrival in a saved guide.
export function includePath(row:TreeItem, search:boolean, kind?:string) {
  return row.kind!=='PATH_SEGMENT' || search || kind==='PATH_SEGMENT' || row.details?.arrivalEvidence===true
}

/** Roll up complete, authorized matches BEFORE slicing a page. Only immediate children
 * of the requested branch go over the wire. Missing ancestors in a saved pack are skipped. */
export function treeLevel<T extends TreeItem>(items: readonly T[], lookup: (id:string) => T | undefined, options: Options) {
  const children = new Map<string,{row:T; count:number; expandable:boolean}>()
  // Filtered trees can match pitches independently. Keep the existing rollup
  // for paths that actually contain a matching route.
  const routes = new Set(items.filter(row => row.kind === 'ROUTE').map(row => row.id))
  const scopes=new Map<string,Map<string|null,AdministrativeScope>>()
  const reviewed=items.some(row=>row.details?.administrative)
  let matches = 0, unplaced = 0
  const parent = options.parent ?? null
  // A matched segment remains findable when switching the results to the
  // hierarchy. Leave routing dependencies out of ordinary browsing.
  for (const row of items) {
    if (isMachinePlace(row) || !includePath(row,!!options.search,options.kind)) continue
    const climb = row.kind === 'PROBLEM' || row.kind === 'ROUTE' || row.kind === 'PITCH'
    if (parent && row.parentId !== parent && !row.path?.some(n => n.id === parent)) continue
    const included = row.kind === 'PITCH' && options.kind !== 'PITCH' &&
      row.path?.some(n => n.kind === 'ROUTE' && routes.has(n.id) && n.id !== parent)
    if (placeNotKnown(row)) {
      if (climb && !included) unplaced++
      continue
    }
    const path = (row.path ?? []).filter(n => n.id !== row.id && !isMachinePlace(n))
    if (!row.path?.length && row.parentId) {
      const owner = lookup(row.parentId)
      if (owner) path.push(owner)
    }
    path.push(row)
    const start = options.within ? Math.max(0,path.findIndex(n => n.id === options.within)) : 0
    const visible = path.slice(start).flatMap(n => {
      const current = n.id === row.id ? row : lookup(n.id)
      return current && !(options.hideEmpty && current.kind === 'BOULDER' && current.hasProblems === false) ? [current] : []
    })
    if (!visible.length || !options.filtered && ['APPROACH','PARKING'].includes(visible[0]!.kind)) continue
    const index = parent ? visible.findIndex(n => n.id === parent) + 1 : 0
    if (parent && !index) continue
    const child = visible[index]
    if (!child) continue
    const branch = children.get(child.id) ?? {row:child,count:0,expandable:false}
    if (index + 1 < visible.length) branch.expandable = true
    // Ordinary place totals count problems and routes. Native pitches can
    // share the cliff's path with their route or outlive it in a partial pack.
    // Keep every visible row even when it adds nothing to the climb total.
    const count = options.filtered ? !included :
      row.kind === 'PROBLEM' || row.kind === 'ROUTE' || (row.kind === 'PITCH' && options.kind === 'PITCH')
    if (count) { branch.count++; matches++ }
    if (reviewed) {
      let parts=scopes.get(child.id)
      if(!parts)scopes.set(child.id,parts=new Map())
      addScope(parts,row,count,index+1<visible.length)
    }
    children.set(child.id,branch)
  }
  const order = (row:T) => {
    if (!parent) return OPENING_GROUPS.indexOf(openingGroup(row.kind))
    if (['REGION','AREA','SECTOR'].includes(row.kind)) return 0
    if (['BOULDER','CLIFF'].includes(row.kind)) return 1
    if (['PROBLEM','ROUTE','PITCH'].includes(row.kind)) return 2
    if (['PARKING','APPROACH'].includes(row.kind)) return 4
    return 3
  }
  const rows = [...children.values()].sort((a,b) => order(a.row)-order(b.row) ||
    compareNames(a.row.name,b.row.name) || a.row.id.localeCompare(b.row.id))
  return {items:rows.map(({row,count,expandable}) => ({...row,hasChildren:expandable,
    details:{...row.details,...foldedScopes(row,scopes.get(row.id)),matches:count}})),matches:matches+(parent ? 0 : unplaced),unplaced:parent ? 0 : unplaced}
}
