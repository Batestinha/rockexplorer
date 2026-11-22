import type {RecordState} from '../../../dist/climbing/record-state.js';

/** Legacy access retirement (r2111b, e7 2026-11-22, in the user's stead): once a source has re-delivered a sector with current
 * access, that sector's legacy-obsolete approaches and parkings are retired by the producer's own `retireLegacyContext`
 * ("obsolete until redelivery", user 2026-11-19). Containers retire as before; an access record (PARKING / APPROACH /
 * PATH_SEGMENT) retires only when nothing else holds it, else the whole delivery is refused (422, stable reason):
 * - person_created / person_correction: people's work is never retired by a source;
 * - other_contribution: another live contribution (another source, or a key this delivery does not retire) keeps it;
 * - live_dependent: a live record outside this delivery's retirements still uses it (an approach's parking or segment).
 * Withdrawn contributions are kept, so a later delivery can bring the record back (reversible). */
export const LEGACY_CONTEXT_KINDS:readonly string[]=['REGION','AREA','SECTOR','BOULDER','CLIFF'];
export const LEGACY_ACCESS_KINDS:readonly string[]=['PARKING','APPROACH','PATH_SEGMENT'];
const OWNER_WRITTEN=new Set(['visibility','ratings','sourceResolution','obsolete','verification']);
export type LegacyAccessRefusal={reason:'person_created'|'person_correction'|'other_contribution'|'live_dependent';detail?:string};
export function legacyAccessRefusal(state:RecordState,retiredKeys:ReadonlySet<string>,graph:ReadonlyMap<string,RecordState>,
  retiring:ReadonlySet<string>):LegacyAccessRefusal|null{
  if(state.createdByHuman)return {reason:'person_created'};
  const corrected=Object.keys(state.corrections).filter(key=>!OWNER_WRITTEN.has(key));
  if(corrected.length)return {reason:'person_correction',detail:corrected.sort().join(',')};
  const other=state.contributions.find(c=>!c.withdrawn&&!retiredKeys.has(c.key));
  if(other)return {reason:'other_contribution',detail:other.key};
  const id=state.record.id;
  for(const [otherId,s] of graph){
    if(otherId===id||retiring.has(otherId)||s.record.stage==='ARCHIVED')continue;
    if(s.record.parkingId===id||s.record.segmentIds.includes(id))return {reason:'live_dependent',detail:otherId};
  }
  return null;
}
