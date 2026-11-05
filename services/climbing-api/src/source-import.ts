import type {PoolClient} from 'pg';
import {z} from 'zod';
import {FactProducerSchema,ReviewedFactRevisionV1Schema,reviewedFactHashInput} from '../../../dist/climbing/spatial-observations.js';
import {canonicalHash} from './canonical-hash.js';

const Head=z.object({source_system:FactProducerSchema,source_id:z.string().uuid(),observation_id:z.string().min(1).max(240),revision_id:z.string().uuid()}).passthrough();
const Original=Head.extend({sequence:z.coerce.number().int().positive().safe(),revision:z.coerce.number().int().positive().safe(),
  previous_revision_id:z.string().uuid().nullable(),source_subject_id:z.string().min(1).max(240),field:z.string(),
  scanner_derived:z.boolean(),fact_sha256:z.string().regex(/^[a-f0-9]{64}$/u),fact:ReviewedFactRevisionV1Schema,
  received_at:z.string().datetime({offset:true})});

/** Restore history from already hash-checked owner exports. This is part of the
 * backfill transaction, never a database connection to the former owner. Keeping
 * the original sequences and heads lets the next real revision follow its exact
 * predecessor instead of needing a new approval or a fabricated initial fact. */
export async function importSourceHistory(client:PoolClient,snapshotId:string){
  if((await client.query('SELECT EXISTS(SELECT 1 FROM climbing.source_revisions) populated')).rows[0].populated)
    throw Error('Source history import requires an empty ledger');
  let revisions=0,heads=0;
  for(const kind of ['facts','heads'] as const){
    let after='';
    while(true){
      const rows=(await client.query(`SELECT legacy_id,payload FROM climbing.imported_records
        WHERE origin='rockdb' AND snapshot_id=$1 AND legacy_id LIKE $2 AND legacy_id COLLATE "C">$3 COLLATE "C"
        ORDER BY legacy_id COLLATE "C" LIMIT 500`,[snapshotId,kind+':%',after])).rows;
      if(!rows.length)break;
      if(kind==='facts'){
        const facts=rows.map(row=>z.object({type:z.literal('facts'),data:Original}).strict().parse(row.payload).data);
        for(const row of facts){const f=row.fact;
          if(canonicalHash(reviewedFactHashInput(f))!==f.factSha256||f.factSha256!==row.fact_sha256||f.revisionId!==row.revision_id||
            f.observationId!==row.observation_id||f.revision!==row.revision||f.previousRevisionId!==row.previous_revision_id||
            f.sourceSubjectId!==row.source_subject_id||f.field!==row.field||f.derivation.scannerDerived!==row.scanner_derived)
            throw Error('Retained source revision does not match its signed fact');
        }
        await client.query(`INSERT INTO climbing.source_revisions(sequence,source_system,source_id,observation_id,revision_id,revision,
          previous_revision_id,source_subject_id,field,scanner_derived,fact_sha256,fact,snapshot_id,received_at)
          SELECT r.sequence,r.source_system,r.source_id,r.observation_id,r.revision_id,r.revision,r.previous_revision_id,r.source_subject_id,
            r.field,r.scanner_derived,r.fact_sha256,r.fact,$2,r.received_at FROM jsonb_to_recordset($1::jsonb) AS r(sequence bigint,source_system text,
            source_id uuid,observation_id text,revision_id uuid,revision bigint,previous_revision_id uuid,source_subject_id text,field text,
            scanner_derived boolean,fact_sha256 text,fact jsonb,received_at timestamptz)`,[JSON.stringify(facts),snapshotId]);
        revisions+=facts.length;
      }else{
        const values=rows.map(row=>z.object({type:z.literal('heads'),data:Head}).strict().parse(row.payload).data);
        await client.query(`INSERT INTO climbing.source_heads(source_system,source_id,observation_id,revision_id)
          SELECT r.source_system,r.source_id,r.observation_id,r.revision_id FROM jsonb_to_recordset($1::jsonb)
          AS r(source_system text,source_id uuid,observation_id text,revision_id uuid)`,[JSON.stringify(values)]);
        heads+=values.length;
      }
      after=rows.at(-1).legacy_id;
    }
  }
  // The empty database's planner has no statistics for this freshly restored
  // ledger. Collect them before validating the complete predecessor graph.
  await client.query('ANALYZE climbing.source_revisions');
  await client.query('ANALYZE climbing.source_heads');
  if((await client.query(`SELECT EXISTS(SELECT 1 FROM climbing.source_revisions r LEFT JOIN climbing.source_revisions predecessor
      ON predecessor.source_system=r.source_system AND predecessor.source_id=r.source_id AND predecessor.revision_id=r.previous_revision_id
      WHERE r.revision>1 AND (predecessor.revision_id IS NULL OR predecessor.observation_id<>r.observation_id
        OR predecessor.revision<>r.revision-1)) invalid`)).rows[0].invalid)throw Error('Retained source predecessor is missing');
  if((await client.query(`SELECT EXISTS(SELECT 1 FROM climbing.current_source_facts head JOIN climbing.source_revisions newer
      ON newer.source_system=head.source_system AND newer.source_id=head.source_id AND newer.observation_id=head.observation_id
      WHERE newer.revision>head.revision) invalid`)).rows[0].invalid)throw Error('Retained source head is not current');
  const through=Number((await client.query('SELECT coalesce(max(sequence),0) sequence FROM climbing.source_revisions')).rows[0].sequence);
  if(!Number.isSafeInteger(through))throw Error('Source sequence exceeds the supported cursor range');
  await client.query("SELECT setval(pg_get_serial_sequence('climbing.source_revisions','sequence'),$1,$2)",[Math.max(through,1),through>0]);
  const receipt={snapshotId,revisions,heads,through};
  await client.query('INSERT INTO climbing.source_imports(snapshot_id,receipt) VALUES($1,$2)',[snapshotId,JSON.stringify(receipt)]);
  return receipt;
}

export async function compareSourceHistory(client:PoolClient,snapshotId:string){
  const expected=(await client.query('SELECT receipt FROM climbing.source_imports WHERE snapshot_id=$1',[snapshotId])).rows[0]?.receipt;
  if(!expected)throw Error('Missing source history import receipt');
  const counts=(await client.query(`SELECT (SELECT count(*)::int FROM climbing.source_revisions) revisions,
    (SELECT count(*)::int FROM climbing.source_heads) heads,(SELECT coalesce(max(sequence),0)::text FROM climbing.source_revisions) through`)).rows[0];
  if(counts.revisions!==expected.revisions||counts.heads!==expected.heads||Number(counts.through)!==expected.through)
    throw Error('Source history count comparison failed');
  const invalid=(await client.query(`SELECT EXISTS(SELECT 1 FROM climbing.source_revisions r
    LEFT JOIN climbing.imported_records original ON original.origin='rockdb'
      AND original.legacy_id='facts:'||r.source_id::text||':'||r.revision_id::text AND original.snapshot_id=$1
    WHERE r.snapshot_id<>$1 OR original.legacy_id IS NULL OR r.fact IS DISTINCT FROM original.payload#>'{data,fact}'
      OR r.source_system IS DISTINCT FROM original.payload#>>'{data,source_system}'
      OR r.sequence IS DISTINCT FROM (original.payload#>>'{data,sequence}')::bigint
      OR r.received_at IS DISTINCT FROM (original.payload#>>'{data,received_at}')::timestamptz)
    OR EXISTS(SELECT 1 FROM climbing.source_heads head LEFT JOIN climbing.imported_records original ON original.origin='rockdb'
      AND original.legacy_id='heads:'||head.source_id::text||':'||head.observation_id AND original.snapshot_id=$1
      WHERE original.legacy_id IS NULL OR head.source_system IS DISTINCT FROM original.payload#>>'{data,source_system}'
        OR head.revision_id::text IS DISTINCT FROM original.payload#>>'{data,revision_id}') invalid`,[snapshotId])).rows[0].invalid;
  if(invalid)throw Error('Source history comparison failed');return expected as {snapshotId:string;revisions:number;heads:number;through:number};
}
