import type {Pool} from 'pg';
import {z} from 'zod';
import {RecordIdSchema,assertClimbingGraph} from '../../../dist/climbing/model.js';
import {RecordStateSchema,canonicalValue} from '../../../dist/climbing/record-state.js';
import {canonicalHash as hash} from './canonical-hash.js';
import {importSourceHistory} from './source-import.js';
import {GroupingPolicySchema} from '../../../dist/climbing/grouping.js';

const OriginalSchema=z.object({origin:z.enum(['rockdev','rockdb']),id:RecordIdSchema,revision:z.string().min(1).max(512),
  payload:z.record(z.unknown()),sha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict();
const SnapshotEntrySchema=z.object({state:RecordStateSchema,aliases:z.array(RecordIdSchema).max(4096),
  originals:z.array(OriginalSchema).max(4096),
  derivedFrom:z.array(z.object({origin:z.enum(['rockdev','rockdb']),id:RecordIdSchema}).strict()).max(4096).default([]),
}).strict();
const Entry:z.ZodType<z.output<typeof SnapshotEntrySchema>,z.ZodTypeDef,z.input<typeof SnapshotEntrySchema>>=SnapshotEntrySchema;
export const ClimbingSnapshotSchema=z.object({
  snapshotId:z.string().uuid(),capturedAt:z.string().datetime(),
  origins:z.array(z.object({application:z.enum(['rockdev','rockdb']),watermark:z.string().min(1).max(512),
    recordCount:z.number().int().nonnegative().max(200000),exportSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict()).min(1).max(2),
  entries:z.array(Entry).max(50000),
  // Assets and export metadata have no climbing identity of their own. Retain
  // them independently instead of inventing a place or attaching them arbitrarily.
  supportingOriginals:z.array(OriginalSchema).max(200000).default([]),
  groupingPolicy:GroupingPolicySchema.optional(),
}).strict();
export type ClimbingSnapshot=z.infer<typeof ClimbingSnapshotSchema>;

/** A backfill must cover the entire reference closure and every original
 * identity exactly once. Unmapped records are errors, never skipped rows. */
export function planBackfill(input:unknown){
  const snapshot=ClimbingSnapshotSchema.parse(input);
  if(new Set(snapshot.origins.map(o=>o.application)).size!==snapshot.origins.length)throw Error('Duplicate export origin');
  const byId=new Map(snapshot.entries.map(e=>[e.state.record.id,e])),aliases=new Map<string,string>(),originals=new Set<string>();
  if(byId.size!==snapshot.entries.length)throw Error('Duplicate canonical identity');
  assertClimbingGraph(snapshot.entries.map(e=>e.state.record));
  for(const entry of snapshot.entries)for(const alias of entry.aliases){
    const previous=byId.get(alias);
    if(aliases.has(alias)&&aliases.get(alias)!==entry.state.record.id||
      previous&&alias!==entry.state.record.id&&previous.state.record.stage!=='ARCHIVED')throw Error('Ambiguous legacy identity');
    aliases.set(alias,entry.state.record.id);
  }
  const counts:Record<string,number>={};
  for(const entry of snapshot.entries){const record=entry.state.record;
    if(record.revision<1)throw Error('An imported record must have a positive revision');
    counts[record.kind]=(counts[record.kind]??0)+1;
    if(!aliases.has(record.id))aliases.set(record.id,record.id);
  }
  const allOriginals=[...snapshot.entries.flatMap(e=>e.originals),...snapshot.supportingOriginals];
  for(const original of allOriginals){
      if(!snapshot.origins.some(origin=>origin.application===original.origin))throw Error('Missing export origin');
      if(hash(original.payload)!==original.sha256)throw Error('Original record checksum mismatch');
      const key=original.origin+':'+original.id;
      if(originals.has(key))throw Error('An original record was mapped more than once');originals.add(key);
  }
  for(const entry of snapshot.entries){
    if(!entry.originals.length&&!entry.derivedFrom.length)throw Error('An imported identity needs retained origin evidence');
    for(const source of entry.derivedFrom)if(!originals.has(source.origin+':'+source.id))throw Error('Missing derivation origin');
  }
  for(const origin of snapshot.origins){
    const originals=allOriginals.filter(o=>o.origin===origin.application)
      .sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    if(originals.length!==origin.recordCount||hash(originals)!==origin.exportSha256)
      throw Error('Backfill does not cover the complete declared export');
  }
  const recordsSha256=hash(snapshot.entries.map(e=>e.state.record).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0));
  const aliasesSha256=hash([...aliases].sort(([a],[b])=>a<b?-1:a>b?1:0));
  return {snapshot,aliases,receipt:{snapshotId:snapshot.snapshotId,snapshotSha256:hash(snapshot),records:snapshot.entries.length,
    originals:originals.size,aliases:aliases.size,counts,recordsSha256,aliasesSha256,origins:snapshot.origins}};
}

/** Operator-only, on the core's own database. There is deliberately no HTTP
 * endpoint that lets a producer install migration authority or mint aliases. */
export async function installBackfill(pool:Pool,input:unknown,expectedSha256:string){
  const plan=planBackfill(input),{snapshot,receipt}=plan;
  if(receipt.snapshotSha256!==expectedSha256)throw Error('Backfill differs from the reviewed plan');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='60s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await client.query('SELECT snapshot_sha256,receipt FROM climbing.backfills WHERE snapshot_id=$1',[snapshot.snapshotId])).rows[0];
    if(prior){if(prior.snapshot_sha256!==receipt.snapshotSha256)throw Error('Backfill identity conflict');
      await client.query('COMMIT');return {...prior.receipt,replayed:true};}
    if((await client.query('SELECT EXISTS(SELECT 1 FROM climbing.records) populated')).rows[0].populated)
      throw Error('Initial backfill requires an empty climbing database');
    await client.query('INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,$3)',
      [snapshot.snapshotId,receipt.snapshotSha256,JSON.stringify(receipt)]);
    for(const entry of snapshot.entries){const record=entry.state.record;
      await client.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[record.id,record.revision,JSON.stringify(entry.state)]);
    }
    for(const entry of snapshot.entries){const record=entry.state.record;
      await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,'CREATE','migration:climbing-core',$3,$4,$5)`,
        [record.id,record.revision,receipt.snapshotSha256,snapshot.snapshotId,JSON.stringify(entry.state)]);
      for(const original of entry.originals)await client.query(`INSERT INTO climbing.imported_records
        (record_id,origin,legacy_id,legacy_revision,payload_sha256,payload,snapshot_id) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [record.id,original.origin,original.id,original.revision,original.sha256,JSON.stringify(original.payload),snapshot.snapshotId]);
    }
    for(const original of snapshot.supportingOriginals)await client.query(`INSERT INTO climbing.imported_records
      (record_id,origin,legacy_id,legacy_revision,payload_sha256,payload,snapshot_id) VALUES(NULL,$1,$2,$3,$4,$5,$6)`,
      [original.origin,original.id,original.revision,original.sha256,JSON.stringify(original.payload),snapshot.snapshotId]);
    for(const [alias,id] of plan.aliases)await client.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2)',[alias,id]);
    if(snapshot.groupingPolicy)await client.query(`INSERT INTO climbing.grouping_policy_revisions
      (revision,policy,actor,mutation_id,source_snapshot_id) VALUES($1,$2,'migration:climbing-core',$3,$3)`,
      [snapshot.groupingPolicy.revision,JSON.stringify(snapshot.groupingPolicy),snapshot.snapshotId]);
    await importSourceHistory(client,snapshot.snapshotId);
    const records=(await client.query("SELECT state->'record' record FROM climbing.records ORDER BY id COLLATE \"C\"")).rows.map(r=>r.record);
    const aliases=(await client.query('SELECT alias,record_id FROM climbing.aliases ORDER BY alias COLLATE "C"')).rows.map(r=>[r.alias,r.record_id]);
    if(hash(records)!==receipt.recordsSha256||hash(aliases)!==receipt.aliasesSha256)throw Error('Stored backfill comparison failed');
    await client.query('COMMIT');return {...receipt,replayed:false};
  }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
}
