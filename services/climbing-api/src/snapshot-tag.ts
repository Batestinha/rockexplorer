import {createHash} from 'node:crypto';

/** What an assembly snapshot's body depends on (a2, 2026-11-20; e7's hardening): equal tags mean byte-identical bodies, so a
 * producer's If-None-Match can be answered 304 and a cached body served without loading the graph.
 * - every committed owner write appends to climbing.changes (persistGraph), so the highest sequence moves with any record;
 * - aliases are written beside records but a delete plus an insert keeps their count: the newest created_at moves with any
 *   insert (clock_timestamp), the count with any delete;
 * - the source's climb heads are part of the body;
 * - the build (a deploy may serialise differently) and every flag that reaches what the owner stores or reports. */
export const ASSEMBLY_SNAPSHOT_TAG_VERSION=1;
export const SNAPSHOT_FLAGS=['CLIMBING_SKETCH_PARKINGS','CLIMBING_GUIDE_DRAWINGS','CLIMBING_DOCUMENTARY_PHOTOS','CLIMBING_APPROACH_PASSAGES','CLIMBING_APPROACH_ROCKS','CLIMBING_UNVERIFIED_READINGS',
  'CLIMBING_VIEW_CHILD_DETAILS','CLIMBING_APPROACH_EXPOSURE_V2','CLIMBING_OBSOLETE_RECORDS','CLIMBING_APPROACH_DERIVATIONS',
  'CLIMBING_UNNAMED_APPROACHES','CLIMBING_SNAPSHOT_RETAINED_ALIASES'] as const;
export type SnapshotTagInputs={sourceId:string;changeSequence:string;aliasCount:string;aliasNewest:string;
  heads:readonly {climb_id:string;revision:unknown;revision_id:unknown;operation:unknown;context_ids:unknown}[]};
export function snapshotBuild(env:Record<string,string|undefined>=process.env){
  return {commit:env.ROCKSUITE_SOURCE_COMMIT||'unknown',flags:SNAPSHOT_FLAGS.map(name=>[name,env[name]??'']) as [string,string][]};
}
export function assemblySnapshotTag(inputs:SnapshotTagInputs,env:Record<string,string|undefined>=process.env):string{
  const heads=[...inputs.heads].sort((a,b)=>a.climb_id<b.climb_id?-1:a.climb_id>b.climb_id?1:0)
    .map(h=>[h.climb_id,String(h.revision),String(h.revision_id),String(h.operation),JSON.stringify(h.context_ids??null)]);
  return createHash('sha256').update(JSON.stringify([ASSEMBLY_SNAPSHOT_TAG_VERSION,snapshotBuild(env),inputs.sourceId,inputs.changeSequence,
    inputs.aliasCount,inputs.aliasNewest,heads])).digest('hex');
}
