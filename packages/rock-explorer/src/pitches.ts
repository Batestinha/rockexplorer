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
