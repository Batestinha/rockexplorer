import type pg from 'pg';
import {z} from 'zod';
import {Sha256Schema,ApproachNetworkManifestSchema} from '@topomare/geography-contracts';

export const GeographicActivationSchema=z.object({snapshotId:z.string().min(1).max(240),sourceSha256:Sha256Schema,
  expectedPreviousSnapshotId:z.string().min(1).max(240).nullable(),approachReleaseId:z.string().min(1).max(240),
  // Old installations can have independently dated search and authoring data.
  // Rollback binds that exact retained pair; new publications omit this field.
  approachSourceSha256:Sha256Schema.optional(),
}).strict();
/** All row/file validation happens during prepare. This bounded pointer change
 * runs inside the map publisher's cutover; it is also used for matching rollback. */
export async function activateGeographicSnapshot(pool:pg.Pool,raw:unknown,transaction?:pg.PoolClient){
  const op=GeographicActivationSchema.parse(raw),db=transaction??await pool.connect();
  try{if(!transaction)await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='5s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:geographic-import',0)),pg_advisory_xact_lock(hashtextextended('shared-approach-write.v2',0))");
    const previous=(await db.query('SELECT snapshot_id FROM rockexplorer.geographic_search_snapshots WHERE active FOR UPDATE')).rows[0]?.snapshot_id??null;
    if(previous!==op.expectedPreviousSnapshotId&&previous!==op.snapshotId)throw Error('Active geographic snapshot changed; reprepare the publication');
    const candidate=(await db.query('SELECT source_sha256,coverage,entry_count FROM rockexplorer.geographic_search_snapshots WHERE snapshot_id=$1 FOR UPDATE',[op.snapshotId])).rows[0];
    if(!candidate||candidate.source_sha256!==op.sourceSha256||candidate.coverage.state!=='READY'||Number(candidate.entry_count)<300||
      !['MAINLAND','MADEIRA','AZORES'].every(t=>candidate.coverage.territories.includes(t)))throw Error('Geographic snapshot is not completely prepared');
    const row=(await db.query('SELECT manifest FROM rockexplorer.approach_network_releases WHERE release_id=$1',[op.approachReleaseId])).rows[0];
    const network=ApproachNetworkManifestSchema.parse(row?.manifest);
    if(network.source.sha256!==(op.approachSourceSha256??op.sourceSha256))throw Error('Authoring network differs from the bound OSM input');
    await db.query('UPDATE rockexplorer.geographic_search_snapshots SET active=false WHERE active AND snapshot_id<>$1',[op.snapshotId]);
    await db.query('UPDATE rockexplorer.geographic_search_snapshots SET active=true WHERE snapshot_id=$1',[op.snapshotId]);
    await db.query('UPDATE rockexplorer.navigation_runtime_state SET network_release_id=$1 WHERE singleton',[op.approachReleaseId]);
    if(!transaction)await db.query('COMMIT');return {snapshotId:op.snapshotId,previousSnapshotId:previous,approachReleaseId:op.approachReleaseId};
  }catch(e){if(!transaction)await db.query('ROLLBACK');throw e;}finally{if(!transaction)db.release();}
}
