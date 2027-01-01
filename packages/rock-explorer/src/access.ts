import type { Entry, Observation, Point, Shape, Translate } from './records'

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
  stage?: string
  obsolete?: unknown
  information?: {accessRules?:Observation[]}
  spatial?: { evidenceIds?: string[]; horizontalUncertaintyMetres?: number | null; point?: Shape | null }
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
// Saved views contain both owner records (stage) and Explorer entries (lifecycle).
export function currentAccess(record: AccessRecord) {
  return !record.obsolete && ![record.lifecycle, record.stage].some(stage => stage === 'ARCHIVED' || stage === 'BUSTED')
}

// A legacy record can have no status at all. Missing or conflicting
// status on a reviewed arrival cannot establish a usable start.
export function parkingRestriction(record?: AccessRecord) {
  if (record?.kind !== 'PARKING') return
  const tags = record.spatial?.evidenceIds ?? []
  const statuses = tags.filter(t => t.startsWith('access:'))
  if (!statuses.length && !tags.includes('rockingest:walk:v1') && !tags.includes('rockingest:parking:v1')) return
  if (statuses.length === 1 && statuses[0] === 'access:OPEN') return
  if (statuses.includes('access:CLOSED')) return 'CLOSED'
  if (statuses.includes('access:WITHHELD')) return 'WITHHELD'
  return 'UNKNOWN'
}

export function linkedParking(record: AccessRecord, entries: AccessRecord[]) {
  if (!record.parkingId || !currentAccess(record)) return
  return entries.find(e => e.kind === 'PARKING' && e.id === record.parkingId && currentAccess(e))
}

export function parkingWalks(entries: AccessRecord[], parkingId: string, sectorId: string) {
  return entries.filter(e => e.kind === 'APPROACH' && currentAccess(e) && e.parkingId === parkingId && e.sectorId === sectorId)
}
// A target beyond a gap is never an arrival. Saved records carry the same
// source evidence even when the owner cannot supply directions or a map.
export function fragment(record?: AccessRecord, journey?: Journey) {
  // Cards have the walk tags. A saved detail can retain the reviewed
  // journey without those tags or the owner's generated notice.
  const ids = record?.spatial?.evidenceIds ?? []
  const tags = ids.includes('rockingest:walk:v1') ? ids : []
  const reviewed = journey?.reviewed ? journey : undefined
  // Never combine two different snapshots into a new pair of endpoints.
  const starts = tags.filter(t => t.startsWith('start:'))
  const ends = tags.filter(t => t.startsWith('end:'))
  const start = reviewed ? reviewed.start : starts.length === 1 ? starts[0]!.slice(6) : undefined
  const end = reviewed ? reviewed.end : ends.length === 1 ? ends[0]!.slice(4) : undefined
  const trailhead = !record?.parkingId && start === 'TRAILHEAD'
  const startJunction = start === 'NETWORK_JUNCTION'
  const endJunction = end === 'NETWORK_JUNCTION'
  // A stale gap target must not extend a reviewed junction to a rock.
  const hideTargets = reviewed ? end !== 'GAP' : ends.includes('end:NETWORK_JUNCTION')
  const targets = hideTargets ? [] :
    tags.filter(t => t.startsWith('toward:')).map(t => t.split(':')[1]!)
  const startGap = reviewed ? reviewed.start === 'GAP' : tags.includes('start:GAP')
  const endGap = reviewed ? reviewed.end === 'GAP' : tags.includes('end:GAP')
  const unknown = reviewed ? reviewed.scope === 'UNKNOWN' : tags.includes('scope:UNKNOWN')
  const partial = reviewed ? reviewed.scope === 'PARTIAL' : tags.includes('scope:PARTIAL')
  if (!targets.length && !startGap && !endGap && !startJunction && !endJunction && !unknown && !partial) return
  const status = reviewed?.status ?? tags.find(t => t.startsWith('access:'))?.slice(7)
  return { targets, status, startGap, endGap, startJunction, endJunction, unknown, trailhead, uncertainty: record?.spatial?.horizontalUncertaintyMetres }
}
export interface Place { id: string; kind: string; name: string }
export interface Walk { record: AccessRecord; mode: ApproachMode; preferred: boolean; seconds: number | null; metres: number | null }
export interface ParkingGroup { parking: AccessRecord; walks: Walk[] }
export interface AccessSection { place: Place | null; parkings: ParkingGroup[]; unlinked: Walk[]; unavailable: Walk[] }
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
  // A missing parking record in a partial save does not erase the walk's link.
  return {
    parkings,
    unlinked: orderWalks(walks.filter(w => !w.record.parkingId)),
    unavailable: orderWalks(walks.filter(w => w.record.parkingId && !known.has(w.record.parkingId)))
  }
}

/** Access for one sector, or for every sector of a wider place. A shared parking appears under each sector it serves,
 * with only the walks to that sector. */
export function accessSections(records: AccessRecord[], places: Place[], split: boolean, measure: Measure, sectorId?: string): AccessSection[] {
  const entries = records.filter(e => currentAccess(e) && (!sectorId || e.kind !== 'APPROACH' || e.sectorId === sectorId))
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
  const placed = new Set(sections.flatMap(s => [
    ...s.parkings.flatMap(g => [g.parking.id, ...g.walks.map(w => w.record.id)]),
    ...s.unlinked.map(w => w.record.id), ...s.unavailable.map(w => w.record.id)
  ]))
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

type Journey = import('./records').Item['details']['journey']
export type ApproachMode = 'mapped' | 'fragment' | 'partial' | 'written' | 'unmapped' | 'unknown' | 'unverified'

// A cached leg list cannot override newer or contradictory endpoint evidence.
function evidence(record: AccessRecord) {
  const tags = record.spatial?.evidenceIds ?? []
  const value = (key: string) => {
    const matches = tags.filter(tag => tag.startsWith(key + ':'))
    return matches.length === 1 ? matches[0]!.slice(key.length + 1) : undefined
  }
  const reviewed = tags.includes('rockingest:walk:v1')
  const open = value('access') === 'OPEN'
  return {
    reviewed, unknown: !open && (reviewed || tags.some(tag => tag.startsWith('access:'))),
    verified: reviewed && open && value('basis') === 'field-verified',
    complete: value('scope') === 'COMPLETE' && value('end') === 'DESTINATION' &&
      value('start') === (record.parkingId ? 'PARKING' : 'TRAILHEAD')
  }
}
/** Only the owner's assembled walk is navigable. A source line or a parking pin is insufficient. */
export function approachMode(record: AccessRecord, walk?: { legs: Leg[]; coordinates?: Point[] }, parking?: AccessRecord, journey?: Journey): ApproachMode {
  if (fragment(record) || journey?.scope === 'PARTIAL') return 'partial'
  const path = evidence(record), start = parking && evidence(parking)
  if (path.unknown || start?.unknown || parkingRestriction(parking) || journey?.status === 'UNKNOWN') return 'unknown'
  if (!currentAccess(record) || !record.sectorId) return 'unverified'
  if (record.parkingId && (parking?.kind !== 'PARKING' || parking.id !== record.parkingId || !currentAccess(parking))) return 'unverified'
  if (start?.reviewed && !start.verified) return 'unverified'
  if (path.reviewed && (!path.complete || !path.verified || (record.parkingId && !start?.verified))) return 'unverified'
  if (journey && (!journey.navigation || journey.blocked || journey.status !== 'OPEN' || journey.scope !== 'COMPLETE' ||
      journey.end !== 'DESTINATION' || journey.start !== (record.parkingId ? 'PARKING' : 'TRAILHEAD'))) return 'unverified'
  if (!record.segmentIds?.length || !walk?.legs.length)
    return record.description?.trim() ? 'written' : 'unmapped'
  if (record.approachTerminal?.outcome === 'UNREACHED' || record.approachTerminal?.outcome === 'STARTS_INSIDE' ||
      walk.legs.some(l => l.instruction === 'ESTIMATED' || l.instruction === 'UNVERIFIED')) return 'partial'
  if (path.reviewed && record.parkingId) {
    // Match walkingState's exact origin check. The owner has already oriented the saved line.
    const point = parking?.spatial?.point
    const from = walk.coordinates?.[0]
    if (point?.type !== 'Point' || !point.coordinates || !from || !walk.coordinates?.[1] ||
        !Number.isFinite(from[0]) || !Number.isFinite(from[1]) ||
        point.coordinates[0] !== from[0] || point.coordinates[1] !== from[1]) return 'unverified'
  }
  return 'mapped'
}
