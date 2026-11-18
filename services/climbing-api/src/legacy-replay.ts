/** The retired raw-fact intake cannot be replayed once delivery rules 5 are active: the producer owns import
 * assembly, and withdrawn imports return only through a complete RockSuite delivery. */
export class LegacyReplayRetired extends Error{
  constructor(){super('Legacy source replays are retired: Rockingest delivers complete climbs under delivery rules 5');this.name='LegacyReplayRetired';}
}
/** Kept as a typed switch so the retired replay code stays compiled and reviewable. */
export const LEGACY_REPLAYS_RETIRED:boolean=true;
