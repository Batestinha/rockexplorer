import type { Entry, Observation, Translate } from './records'

// A citation or observation timestamp does not end a restriction.
export function accessDates(t: Translate, rule: Pick<Observation,'sourceDate'|'observedAt'|'validFrom'|'validUntil'>) {
  return [
    rule.validFrom && t('From','Desde')+' '+rule.validFrom,
    rule.validUntil && t('Until','Até')+' '+rule.validUntil,
    rule.sourceDate ? t('Source date','Data da fonte')+' '+rule.sourceDate :
      rule.observedAt && t('Observed on','Observado em')+' '+rule.observedAt.slice(0,10)
  ].filter(Boolean).join(' · ')
}

/** A parking or approach as its owner sends it in a record's access list. */
export interface AccessRecord extends Entry {
  information?: {accessRules?:Observation[]}
  spatial?: { evidenceIds?: string[]; horizontalUncertaintyMetres?: number | null }
  parkingId?: string | null
  sectorId?: string | null
  sectorIds?: string[]
  sectorName?: string
  parkingName?: string
  description?: string
  segmentIds?: string[]
  approachTerminal?: { outcome: string } | null
  sourceAccess?: { minutes: number | null; metres: number | null }
}
// A target beyond a gap is never an arrival. Saved records carry the same
// source evidence even when the owner cannot supply directions or a map.
export function fragment(record: AccessRecord) {
  const tags = record.spatial?.evidenceIds ?? []
  if (!tags.includes('rockingest:walk:v1')) return
  const targets = tags.filter(t => t.startsWith('toward:')).map(t => t.split(':')[1]!)
  const startGap = tags.includes('start:GAP'), endGap = tags.includes('end:GAP')
  if (!targets.length && !startGap && !endGap && !tags.includes('scope:PARTIAL') && !tags.includes('scope:UNKNOWN')) return
  const status = tags.find(t => t.startsWith('access:'))?.slice(7)
  return { targets, status, startGap, endGap, uncertainty: record.spatial?.horizontalUncertaintyMetres }
}
export interface Place { id: string; kind: string; name: string }
export interface Walk { record: AccessRecord; mode: ApproachMode; preferred: boolean; seconds: number | null; metres: number | null }
export interface ParkingGroup { parking: AccessRecord; walks: Walk[] }
export interface AccessSection { place: Place | null; parkings: ParkingGroup[]; unknown: Walk[] }
export type Measure = (record: AccessRecord) => Omit<Walk, 'record'>

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
/** The preferred walk first, then the shortest one. A walk nobody measured follows the measured ones. */
export function orderWalks(walks: Walk[]) {
  const last = Number.MAX_SAFE_INTEGER
  return [...walks].sort((a, b) => Number(b.preferred) - Number(a.preferred)
    || (a.seconds ?? last) - (b.seconds ?? last) || (a.metres ?? last) - (b.metres ?? last)
    || byName(a.record.name, b.record.name) || byName(a.record.id, b.record.id))
}

/** Where to park, then the walks that start there. A walk whose parking is not in the list is never guessed onto one. */
function parkFirst(entries: AccessRecord[], measure: Measure, serves: (parking: AccessRecord) => boolean) {
  const walks = entries.filter(e => e.kind === 'APPROACH').map(record => ({ record, ...measure(record) }))
  const parkings = entries.filter(e => e.kind === 'PARKING')
    .map(parking => ({ parking, walks: orderWalks(walks.filter(w => w.record.parkingId === parking.id)) }))
    .filter(group => group.walks.length || serves(group.parking))
    .sort((a, b) => Number(b.walks.length > 0) - Number(a.walks.length > 0) || byName(a.parking.name, b.parking.name) || byName(a.parking.id, b.parking.id))
  const known = new Set(parkings.map(group => group.parking.id))
  return { parkings, unknown: orderWalks(walks.filter(w => !w.record.parkingId || !known.has(w.record.parkingId))) }
}

/** Access for one sector, or for every sector of a wider place. A shared parking appears under each sector it serves,
 * with only the walks to that sector. */
export function accessSections(entries: AccessRecord[], places: Place[], split: boolean, measure: Measure): AccessSection[] {
  if (!entries.length) return []
  if (!split) return [{ place: null, ...parkFirst(entries, measure, () => true) }]
  const names = new Map(places.map(place => [place.id, place]))
  const ids = new Set(entries.flatMap(e => e.kind === 'APPROACH' ? e.sectorId ?? [] : e.sectorIds ?? []).filter(id => names.has(id)))
  const parkings = entries.filter(e => e.kind === 'PARKING')
  const sections: AccessSection[] = [...ids].map(id => ({
    place: names.get(id)!,
    ...parkFirst([...parkings, ...entries.filter(e => e.kind === 'APPROACH' && e.sectorId === id)], measure,
      parking => parking.sectorIds?.includes(id) ?? false)
  })).sort((a, b) => byName(a.place!.name, b.place!.name))
  const placed = new Set(sections.flatMap(s => [...s.parkings.flatMap(g => [g.parking, ...g.walks.map(w => w.record)]), ...s.unknown.map(w => w.record)]).map(e => e.id))
  const rest = entries.filter(e => !placed.has(e.id))
  return rest.length ? [...sections, { place: null, ...parkFirst(rest, measure, () => true) }] : sections
}

/** A computed time can be badly wrong where the terrain model meets a cliff edge: one 1.3 km walk came out at 408 minutes.
 * Slower than 6 seconds a metre (0.6 km/h) is not a walking pace, so no time is better than that one. */
export function credibleSeconds(seconds: number | null | undefined, metres: number | null) {
  return seconds != null && !(metres && seconds > 60 && seconds / metres > 6) ? seconds : null
}
export function shownMetres(metres: number) {
  return metres >= 1000 ? { value: Math.round(metres / 100) / 10, unit: 'km' } : { value: metres < 50 ? Math.round(metres) : Math.round(metres / 10) * 10, unit: 'm' }
}

export interface Leg { instruction: string; metres: number; basis?: string }
/** A traced path bends every few metres. A leg too short to act on joins the one before it, so its distance is kept.
 * Sections that are estimated or unverified always stay visible. */
export function readableLegs(legs: Leg[], shortest = 25): Leg[] {
  const doubtful = (leg: Leg) => ['ESTIMATED', 'UNVERIFIED'].includes(leg.instruction)
  const merged: Leg[] = []
  for (const leg of legs) {
    const previous = merged.at(-1)
    if (previous && leg.metres < shortest && !doubtful(leg) && !doubtful(previous) && leg.basis === previous.basis) previous.metres += leg.metres
    else merged.push({ ...leg })
  }
  return merged
}

export type ApproachMode = 'mapped' | 'partial' | 'written' | 'unmapped'
/** Only the owner's assembled walk is navigable. A source line or a parking pin is insufficient. */
export function approachMode(record: AccessRecord, walk?: { legs: Leg[] }): ApproachMode {
  if (fragment(record)) return 'partial'
  if (!record.segmentIds?.length || !walk?.legs.length)
    return record.description?.trim() ? 'written' : 'unmapped'
  return record.approachTerminal?.outcome === 'UNREACHED' || record.approachTerminal?.outcome === 'STARTS_INSIDE' ||
    walk.legs.some(l => l.instruction === 'ESTIMATED' || l.instruction === 'UNVERIFIED') ? 'partial' : 'mapped'
}
