import type {DatabasePool} from './database.js';
import {SCANNING_SOURCE_KEYS} from './scanning-source-keys.js';

/** Whether any public scanning source is due or has an abandoned claim. Imports nothing heavy: the host's heavy-work
 * dispatcher runs this in a fresh process every few seconds. */
export async function pendingSourceWork(pool:Pick<DatabasePool,'query'>){
  return Boolean((await pool.query(`SELECT EXISTS(SELECT 1 FROM rockexplorer.geographic_sources s JOIN rockexplorer.source_publication_policies p ON p.source_id=s.id
    WHERE s.enabled AND p.publication_allowed AND s.adapter_key=ANY($1::text[]) AND (
      ((s.next_refresh_at IS NULL OR s.next_refresh_at<=clock_timestamp()) AND NOT EXISTS(SELECT 1 FROM rockexplorer.source_jobs j WHERE j.source_id=s.id AND j.state IN ('PENDING','RUNNING')))
      OR EXISTS(SELECT 1 FROM rockexplorer.source_jobs j WHERE j.source_id=s.id AND j.state IN ('PENDING','RUNNING') AND (j.claim_until IS NULL OR j.claim_until<clock_timestamp())))) pending`,[[...SCANNING_SOURCE_KEYS]])).rows[0]?.pending);
}
