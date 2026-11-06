import {IncrementalSha256} from '../map/sha256-incremental.js';
export class RockdevSharedApproachError extends Error{
  constructor(readonly code:'resource_not_found'|'resource_unavailable'|'revision_conflict'|'idempotency_conflict'|
    'invalid_geometry'|'invalid_endpoint'|'invalid_place'|'missing_owner_context'|'invalid_membership'|'dependent_approaches'|'no_change'|
    'upgrade_required',message:string){super(message);}
}
/** Original mutation plus component scope makes replayed browser/server drafts
 * agree on fork and connector identities without replacing queued requests. */
export function approachComponentIdentity(mutationId:string,scope:string):string{
  const sha=new IncrementalSha256().update(new TextEncoder().encode(`topomare.rockdev.approach-component.v1:${mutationId}:${scope}`)).digestHex();
  return `${sha.slice(0,8)}-${sha.slice(8,12)}-5${sha.slice(13,16)}-${((Number.parseInt(sha[16]!,16)&3)|8).toString(16)}${sha.slice(17,20)}-${sha.slice(20,32)}`;
}
export const approachConflict=(message:string):never=>{throw new RockdevSharedApproachError('revision_conflict',message);};
