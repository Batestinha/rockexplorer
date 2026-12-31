import type { Entry, Item } from './records'

/** Older owner snapshots inferred one pitch whenever they had no sequence.
 * Only show a stated count or the size of a complete, readable sequence. */
export function pitchCount(details: Item['details']) {
  const route=details.route
  if (!route) return null
  return route.statedPitchCount ?? (route.pitchSequenceComplete && route.pitchIds.length ? route.pitchIds.length : null)
}

export function orderedPitches(ids: readonly string[], entries: readonly Entry[]) {
  const byId=new Map(entries.filter(child=>child.kind==='PITCH').map(child=>[child.id,child]))
  return ids.map(id=>byId.get(id))
}

export function pitchTitle(entry: Entry, printed = entry.printedLabel) {
  if(entry.kind!=='PITCH')return entry.name
  // The list serializer omits printedLabel but explicitly identifies an
  // unnamed climb and formats its printed code with this prefix.
  const prefix='Unnamed climb · '
  if(!printed && 'details' in entry && (entry as Item).details.nameKnown===false &&
    entry.name.startsWith(prefix))return entry.name.slice(prefix.length)
  if(printed && (!entry.name || entry.name==='Unnamed climb · '+printed))return printed
  return entry.name
}

// STYLE is source testimony, independent of the normalized protection enum.
// Only group distinct statements covered by exactly the same evidence.
export function styleChoices(item?: Item) {
  const d=item?.details
  if(!d || (d.roped?.protectionStyle ?? d.protectionStyle)!=='UNKNOWN')return []
  const rows=d.information?.classifications?.filter(row=>row.kind==='STYLE') ?? []
  const first=rows[0]
  if(rows.length<2 || !first?.sourceId || !first.evidenceIds?.length ||
    new Set(rows.map(row=>row.id)).size!==rows.length ||
    !rows.every(row=>row.id && row.sourceId===first.sourceId && row.sourceDate===first.sourceDate &&
      JSON.stringify(row.evidenceIds)===JSON.stringify(first.evidenceIds)))return []
  return rows
}

export function publicPlace(place: Item | undefined, id:string, kind:'SECTOR'|'AREA'|'BOULDER'|'CLIFF'|'PATH_SEGMENT'):place is Item {
  return !!place && place.id===id && place.kind===kind && !!place.view && !place.details.obsolete &&
    place.lifecycle!=='ARCHIVED' && !['MARKED_PENDING','PENDING'].includes(place.view.record?.review ?? '') &&
    place.view.record?.visibility==='PUBLIC'
}

export function inheritedAccessAllowed(item:Item, sector: Item, id:string) {
  return publicPlace(sector,id,'SECTOR') && walkingAllowed([item,sector])
}

// A saved detail can carry the full owner record without the convenience projection.
// An explicitly empty list is authoritative, even on an older device.
export function accessRules(place:Item){
  return place.details.information?.accessRules ?? place.view?.record?.information?.accessRules ?? []
}

export function walkingAllowed(places:Item[]){
  return places.every(row=>!accessRules(row).some(rule=>rule.kind==='CLOSURE'||rule.id==='rockingest:withheld') &&
    !row.details.accessNotices?.some(n=>n.rule ? n.rule.kind==='CLOSURE'||n.rule.id==='rockingest:withheld' : /\b(closed|closure|nesting|prohibit\w*|forbidden|nidifica\w*|interdi\w*|proibi\w*|encerrad\w*)/iu.test(n.text)))
}

// Only physical ownership can transmit a formation's conditions. An adjacent
// rock, shared photograph or sector membership is not evidence of ownership.
export function formationRef(item:Item){
  const chain=item.view?.ancestors??[]
  const rock=chain.at(-1),sector=chain.at(-2)
  if(!['PROBLEM','ROUTE','PITCH'].includes(item.kind)||!rock||sector?.kind!=='SECTOR'||
      (rock.kind!=='BOULDER'&&rock.kind!=='CLIFF')||item.parentId!==rock.id||
      item.details.climb?.rockId!==rock.id||item.details.climb.sectorId!==sector.id||
      markedRock(item))return
  return {id:rock.id,kind:rock.kind,sectorId:sector.id} as const
}
function markedRock(item:Item){
  return [item.verification,item.details.verification].some(v=>v?.unverified.some(m=>
    m.field==='climb'&&(!m.key||m.key==='rockId'||m.key==='sectorId')))
}

// Resolve typed navigation independently of prose, permissions and dates.
// The owner does not assert that passage is open outside a recorded window.
export function stopsNavigation(rule:{id?:string;kind?:string}){
  return rule.kind==='CLOSURE'||rule.id==='rockingest:withheld'
}
export function accessDecision(places:Item[],complete:boolean){
  const rules=places.map(accessRules)
  const snapshots=places.flatMap(p=>p.details.accessNotices??[])
    .filter(n=>n.rule&&!places.some(p=>p.id===n.placeId))
  const stop=rules.findIndex(group=>group.some(stopsNavigation))
  const closed=rules.some(group=>group.some(r=>r.kind==='CLOSURE'))
  const uncertain=!complete||snapshots.some(n=>n.rule&&stopsNavigation(n.rule))
  // A narrower, explicit statement can be read in its own scope. It
  // never releases the parent, a closure, parking or calculated guidance.
  const scoped=!closed&&!uncertain&&stop>0 ? places.slice(0,stop).find(p=>
    accessRules(p).some(r=>r.kind==='SITE_PRACTICE'&&r.id==='rockingest:directions')) : undefined
  return {blocked:uncertain||stop>=0,scoped}
}
