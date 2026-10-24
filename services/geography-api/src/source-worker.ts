import {randomUUID,createHash} from 'node:crypto';
import type {DatabasePool} from './database.js';
import {discoveryTransaction} from './discovery-support.js';
import {acquireScanningSource,scanningSourceAdapters} from './scanning-source-adapters.js';
import {parseScanningSourceFeature,hashScanningSourceFeature} from './scanning-source-feature-codec.js';

type Claim={id:string;source_id:string;source_revision:string;adapter:Parameters<typeof acquireScanningSource>[0];reason:string;requested_by:string|null;claim_token:string;attempt:number};
export async function pendingSourceWork(pool:Pick<DatabasePool,'query'>){
  return Boolean((await pool.query(`SELECT EXISTS(SELECT 1 FROM rockexplorer.geographic_sources s JOIN rockexplorer.source_publication_policies p ON p.source_id=s.id
    WHERE s.enabled AND p.publication_allowed AND s.adapter_key=ANY($1::text[]) AND (
      ((s.next_refresh_at IS NULL OR s.next_refresh_at<=clock_timestamp()) AND NOT EXISTS(SELECT 1 FROM rockexplorer.source_jobs j WHERE j.source_id=s.id AND j.state IN ('PENDING','RUNNING')))
      OR EXISTS(SELECT 1 FROM rockexplorer.source_jobs j WHERE j.source_id=s.id AND j.state IN ('PENDING','RUNNING') AND (j.claim_until IS NULL OR j.claim_until<clock_timestamp())))) pending`,[[...scanningSourceAdapters.keys()]])).rows[0]?.pending);
}
/** Public, permission-registered geography only. Claims and staged pages are
 * separate from immutable snapshots, so partial or failed acquisitions cannot
 * become visible through the provider. */
export async function runSourcePass(pool:DatabasePool,signal:AbortSignal,acquire=acquireScanningSource){
 const token=randomUUID();
 const claim=await discoveryTransaction(pool,async db=>{
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:source-acquisition',0))");
  const due=(await db.query(`SELECT p.* FROM rockexplorer.geographic_sources p JOIN rockexplorer.source_publication_policies o ON o.source_id=p.id
   WHERE p.enabled AND o.publication_allowed AND p.adapter_key=ANY($1::text[]) AND (p.next_refresh_at IS NULL OR p.next_refresh_at<=clock_timestamp())
   AND NOT EXISTS(SELECT 1 FROM rockexplorer.source_jobs j WHERE j.source_id=p.id AND j.state IN ('PENDING','RUNNING')) ORDER BY p.next_refresh_at NULLS FIRST,p.id LIMIT 1`,[[...scanningSourceAdapters.keys()]])).rows[0];
  if(due)await db.query(`INSERT INTO rockexplorer.source_jobs(id,source_id,source_revision,adapter,reason)
   VALUES($1,$2,$3,$4,'SCHEDULED')`,[randomUUID(),due.id,due.revision,JSON.stringify({key:due.adapter_key,kind:due.adapter_kind,config:due.adapter_config})]);
  const c=(await db.query<Claim>(`WITH candidate AS(SELECT j.id FROM rockexplorer.source_jobs j JOIN rockexplorer.geographic_sources s ON s.id=j.source_id
   JOIN rockexplorer.source_publication_policies p ON p.source_id=s.id WHERE j.state IN ('PENDING','RUNNING') AND (j.claim_until IS NULL OR j.claim_until<clock_timestamp())
   AND s.enabled AND p.publication_allowed ORDER BY j.created_at,j.id FOR UPDATE OF j SKIP LOCKED LIMIT 1)
   UPDATE rockexplorer.source_jobs j SET state='RUNNING',claim_token=$1,claim_until=clock_timestamp()+interval '6 minutes',attempt=attempt+1
   FROM candidate WHERE j.id=candidate.id RETURNING j.*`,[token])).rows[0];
  if(c)await db.query('DELETE FROM rockexplorer.source_staged_features WHERE job_id=$1',[c.id]);return c;
 });
 if(!claim)return false;
 let ordinal=0;
 try{
  if(claim.attempt>3)throw Error('Source acquisition exhausted its bounded retries');
  const result=await acquire(claim.adapter,AbortSignal.any([signal,AbortSignal.timeout(4*60_000)]),undefined,async batch=>{
   if(ordinal+batch.length>100000||Buffer.byteLength(JSON.stringify(batch))>32*1024**2)throw Error('Source page exceeds its budget');
   await discoveryTransaction(pool,async db=>{
    if(!(await db.query("SELECT 1 FROM rockexplorer.source_jobs WHERE id=$1 AND claim_token=$2 AND claim_until>clock_timestamp() AND state='RUNNING' FOR UPDATE",[claim.id,token])).rowCount)throw Error('Source lease expired');
    await db.query(`INSERT INTO rockexplorer.source_staged_features(job_id,claim_token,ordinal,feature_key,packet)
     SELECT $1,$2,$3+position::int-1,item->>'id',item FROM jsonb_array_elements($4::jsonb) WITH ORDINALITY p(item,position)`,[claim.id,token,ordinal,JSON.stringify(batch)]);
   });ordinal+=batch.length;
  });
  signal.throwIfAborted();
  await discoveryTransaction(pool,async db=>{
   await db.query("SET LOCAL statement_timeout='120s'; SET LOCAL work_mem='8MB'");
   if(!(await db.query(`SELECT 1 FROM rockexplorer.source_jobs j JOIN rockexplorer.geographic_sources s ON s.id=j.source_id
    JOIN rockexplorer.source_publication_policies p ON p.source_id=s.id WHERE j.id=$1 AND j.claim_token=$2 AND j.claim_until>clock_timestamp()
    AND j.state='RUNNING' AND s.revision=j.source_revision AND s.enabled AND p.publication_allowed FOR UPDATE OF j,s,p`,[claim.id,token])).rowCount)throw Error('Source lease or publication permission changed');
   const hash=createHash('sha256');let count=0;
   for(;;){const rows=(await db.query<{ordinal:number;packet:unknown}>('SELECT ordinal,packet FROM rockexplorer.source_staged_features WHERE job_id=$1 AND claim_token=$2 AND ordinal>=$3 ORDER BY ordinal LIMIT 1000',[claim.id,token,count])).rows;
    if(!rows.length)break;for(const row of rows){if(row.ordinal!==count++)throw Error('Source staging sequence changed');hashScanningSourceFeature(hash,parseScanningSourceFeature(row.packet));}}
   if(count!==result.staged?.featureCount||hash.digest('hex')!==result.staged.normalizedSha256)throw Error('Source staging checksum changed');
   await db.query(`INSERT INTO rockexplorer.source_snapshots(id,source_id,state,reason,acquired_at,completed_at,sha256,source_version,feature_count,requested_by,source_revision,adapter,acquisition,normalized_sha256)
    VALUES($1,$2,'COMPLETE',$3,$4,clock_timestamp(),$5,$6,$7,$8,$9,$10,$11,$12)`,[claim.id,claim.source_id,claim.reason,result.acquiredAt,result.sha256,result.sourceVersion,count,claim.requested_by,claim.source_revision,JSON.stringify(claim.adapter),JSON.stringify(result.acquisition),result.staged.normalizedSha256]);
   const inserted=await db.query(`WITH normalized AS(SELECT packet,ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(packet->'geometry'),4326)) geometry
    FROM rockexplorer.source_staged_features WHERE job_id=$1 AND claim_token=$2)
    INSERT INTO rockexplorer.source_features(snapshot_id,feature_key,name,properties,geometry)
    SELECT $1,packet->>'id',packet->>'name',coalesce(packet->'properties','{}'),CASE WHEN GeometryType(geometry)='POINT' THEN geometry ELSE ST_Multi(ST_CollectionExtract(geometry,3)) END
    FROM normalized WHERE NOT ST_IsEmpty(geometry) AND (GeometryType(geometry)='POINT' OR NOT ST_IsEmpty(ST_CollectionExtract(geometry,3)))`,[claim.id,token]);
   if(inserted.rowCount!==count)throw Error('Every published feature needs valid non-empty geometry');
   await db.query(`INSERT INTO rockexplorer.overlay_feature_parts(snapshot_id,feature_key,part,geometry)
    SELECT f.snapshot_id,f.feature_key,row_number() OVER(PARTITION BY f.feature_key)::int,p.geometry FROM rockexplorer.source_features f
    CROSS JOIN LATERAL ST_Subdivide(ST_Transform(ST_Intersection(f.geometry,ST_MakeEnvelope(-180,-85,180,85,4326)),3857),256) p(geometry)
    WHERE f.snapshot_id=$1 AND NOT ST_IsEmpty(p.geometry)`,[claim.id]);
   await db.query(`UPDATE rockexplorer.geographic_sources SET active_snapshot_id=$2,last_complete_at=clock_timestamp(),
    next_refresh_at=clock_timestamp()+make_interval(days=>refresh_days),updated_at=clock_timestamp() WHERE id=$1`,[claim.source_id,claim.id]);
   await db.query("UPDATE rockexplorer.source_jobs SET state='COMPLETE',completed_at=clock_timestamp(),claim_token=NULL,claim_until=NULL WHERE id=$1",[claim.id]);
   await db.query('DELETE FROM rockexplorer.source_staged_features WHERE job_id=$1',[claim.id]);
  });
 }catch(error){
  await discoveryTransaction(pool,async db=>{
   const changed=await db.query(`UPDATE rockexplorer.source_jobs SET state=$3,claim_token=NULL,claim_until=NULL,failure=$4,
    completed_at=CASE WHEN $3='FAILED' THEN clock_timestamp() ELSE NULL END WHERE id=$1 AND claim_token=$2 AND state='RUNNING' RETURNING id`,
    [claim.id,token,signal.aborted?'PENDING':'FAILED',signal.aborted?null:'Geographic source could not be acquired or verified']);
   if(changed.rowCount){await db.query('DELETE FROM rockexplorer.source_staged_features WHERE job_id=$1',[claim.id]);
    if(!signal.aborted)await db.query("UPDATE rockexplorer.geographic_sources SET next_refresh_at=clock_timestamp()+interval '1 day' WHERE id=$1",[claim.source_id]);}
  });
  if(!signal.aborted)throw error;
 }
 return true;
}
