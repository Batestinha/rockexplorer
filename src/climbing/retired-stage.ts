/** Decode retained history and saved drafts without reviving a retired lifecycle option. */
export const currentDevelopmentStage=(value:unknown):unknown=>value==='POTENTIAL_UNVISITED'?'DEVELOPMENT_STARTED':value;

/** Read-only compatibility for retained snapshots and journals. Callers keep
 * their original bytes for integrity and idempotent replay; only views are decoded.
 * Restrict conversion to lifecycle fields so names and source prose are untouched. */
export function readRetiredDevelopmentStages(value:unknown):unknown{
  if(Array.isArray(value))return value.map(readRetiredDevelopmentStages);
  if(value===null||typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,
    key==='stage'||key==='lifecycle'||key==='beforeArchiveStage'?currentDevelopmentStage(item):readRetiredDevelopmentStages(item)]));
}
