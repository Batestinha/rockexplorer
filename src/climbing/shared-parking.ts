import type {RecordFields} from './model.js';

/** A source that names a parking another excerpt of the same book prints (user 2026-11-20, Purgatório's "park P1/P2",
 * printed only on the FHM excerpt's Tapada page). Its contribution, under the printed parking's own id, asserts exactly
 * `sectorIds`: the sectors its own pages say park there. It adds those sectors and its credit to the parking and states
 * nothing else. The parking's name, place and position stay the printing source's; without that source it is gone.
 * Its other fields copy the parking as the owner shows it, and the owner refuses a stale copy (SOURCE_REVISION_CONFLICT). */
export function servesParkingOnly(c:{key:string;fields:Pick<RecordFields,'kind'>;assertedFields?:readonly string[]|undefined}):boolean{
  return c.fields.kind==='PARKING'&&c.key.startsWith('rocksuite:')&&c.assertedFields?.length===1&&c.assertedFields[0]==='sectorIds';
}
