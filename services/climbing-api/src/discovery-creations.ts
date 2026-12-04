import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {ClimbingRecordSchema} from '../../../dist/climbing/model.js';
import {publicRecordState,canonicalValue} from '../../../dist/climbing/record-state.js';
import {DiscoveryOriginsRequestSchema} from '../../../dist/climbing/discovery-provenance.js';

/** An operator-owned export of immutable creation evidence, not a current replica.
 * The reader needs only the owner's database credential; consumers never receive it. */
export function creationEntry(row:{id:string;sequence:string;created_at:Date|string;record:unknown}){
  const decoded=publicRecordState({record:row.record}) as {record:unknown};
  const record=ClimbingRecordSchema.parse(decoded.record);
  if(record.id!==row.id)throw Error('Creation identity mismatch');
  if(!['BOULDER','CLIFF'].includes(record.kind)||record.stage==='ARCHIVED'||!record.spatial.point)return null;
  return {record,createdAt:new Date(row.created_at).toISOString(),sequence:row.sequence,
    originalSha256:createHash('sha256').update(canonicalValue(row.record)).digest('hex')};
}

export async function exportDiscoveryCreations(c:PoolClient,before:string){
  z.string().datetime({offset:true}).parse(before);
  const through=String((await c.query('SELECT coalesce(max(sequence),0)::text through FROM climbing.changes')).rows[0].through);
  const entries:NonNullable<ReturnType<typeof creationEntry>>[]=[];
  let after='',examined=0,bytes=0;
  while(true){
    const rows=(await c.query(`SELECT r.id,first.sequence::text,first.created_at,first.state->'record' record
      FROM climbing.records r CROSS JOIN LATERAL (
        SELECT sequence,created_at,state FROM climbing.changes WHERE record_id=r.id ORDER BY revision LIMIT 1
      ) first WHERE r.id COLLATE "C">$1 COLLATE "C" AND r.state#>>'{record,kind}' IN ('BOULDER','CLIFF')
        AND r.state#>>'{record,stage}'<>'ARCHIVED' AND first.created_at<=$2::timestamptz
        AND first.sequence<=$3::bigint ORDER BY r.id COLLATE "C" LIMIT 100`,[after,before,through])).rows;
    if(!rows.length)break;
    for(const row of rows){
      if(++examined>10000)throw Error('Creation export exceeds 10000 records; scope the operation');
      bytes+=Buffer.byteLength(JSON.stringify(row.record));
      if(bytes>24*1024*1024)throw Error('Creation export exceeds 24 MiB');
      const entry=creationEntry(row);if(entry)entries.push(entry);
      after=row.id;
    }
  }
  return {contract:'rockexplorer.discovery-creations.v1' as const,before,through,examined,entries};
}

export async function verifyDiscoveryOrigins(c:PoolClient,raw:unknown){
  const input=z.object({contract:z.literal('rockdev.opportunity-backfill-provenance.v1'),
    entries:z.array(DiscoveryOriginsRequestSchema).max(10000)}).strict().parse(raw);
  let matched=0;const failures:{placeId:string;leadId:string;reason:string}[]=[];
  for(let start=0;start<input.entries.length;start+=100){
    const page=input.entries.slice(start,start+100);
    const records=new Map((await c.query(`SELECT id,state->'record'->'discoveryOrigins' origins
      FROM climbing.records WHERE id=ANY($1::text[])`,[page.map(e=>e.placeId)])).rows.map(r=>[r.id,r.origins??[]]));
    for(const entry of page)for(const origin of entry.origins){
      const actual=(records.get(entry.placeId) as {leadId:string;leadKind:string}[]|undefined)
        ?.filter(o=>o.leadId===origin.leadId&&o.leadKind===origin.leadKind)??[];
      if(actual.length===1&&canonicalValue(actual[0])===canonicalValue(origin))matched++;
      else failures.push({placeId:entry.placeId,leadId:origin.leadId,reason:actual.length===0?'missing':actual.length>1?'duplicate':'different'});
    }
  }
  return {contract:'rockexplorer.discovery-provenance-verification.v1',places:input.entries.length,matched,failures,verified:failures.length===0};
}
