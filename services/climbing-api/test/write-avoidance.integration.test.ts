import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {LegacySourceFixture} from './legacy-source-fixture.js';
import {SourceFactLedger,type DeliveryAuthority} from '../src/source-ledger.js';
import {sourcePayload} from './source-fixtures.js';

// Owner writes that change nothing must not be written: on 2026-11-09 a delivery rewrote all
// ~1,800 import findings and, through revision-only record updates, thousands of reference rows.
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('owner write avoidance',()=>{
  let admin:pg.Pool,pool:pg.Pool,database:string;
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='write_avoidance_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href});
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql',
      '007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql','012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql','018_rocksuite_climbs.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    const policy={schemaVersion:1,revision:1,distances:{sectorMetres:50,areaMetres:500,regionMetres:5000},updatedAt:new Date().toISOString(),updatedBy:null};
    await pool.query('INSERT INTO climbing.grouping_policy_revisions(revision,policy,actor,mutation_id) VALUES(1,$1,$2,$3)',
      [JSON.stringify(policy),'synthetic-policy',randomUUID()]);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});

  it('re-projecting an unchanged graph leaves import findings and references untouched',async()=>{
    await currentTestSchema(pool);const store=new ClimbingStore(pool),projector=new LegacySourceFixture(store),payload=sourcePayload();
    const authorizationId=randomUUID(),authority:DeliveryAuthority={kind:'HUMAN',authorizationId,
      actor:{id:payload.submittedByUserId,decisionId:authorizationId},
      recheck:async()=>({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]})};
    await new SourceFactLedger(pool,(client,input)=>projector.project(client,input)).receive(payload,authority);
    const findings=async()=>(await pool.query('SELECT record_id,code,xmin::text,noted_at FROM climbing.import_findings ORDER BY record_id,code')).rows;
    const references=async()=>(await pool.query(`SELECT 's' t,record_id,target_id,xmin::text FROM climbing.structural_references
      UNION ALL SELECT 'p',record_id,target_id,xmin::text FROM climbing.projection_references ORDER BY 1,2,3`)).rows;
    const before={findings:await findings(),references:await references()};
    expect(before.findings.length).toBeGreaterThan(0);expect(before.references.length).toBeGreaterThan(0);

    // A projection with nothing new recomputes the same findings and writes none of them.
    const client=await pool.connect();
    try{
      await client.query('BEGIN');await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      await store.projectSources(client,authority.actor,randomUUID(),[]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    expect(await findings()).toEqual(before.findings);

    // A revision-only update (what outline invalidation writes) keeps every reference row.
    await pool.query(`UPDATE climbing.records SET revision=revision+1,
      state=jsonb_set(state,'{record,revision}',to_jsonb(revision+1)),updated_at=clock_timestamp()`);
    expect(await references()).toEqual(before.references);

    // A changed path still refreshes that record's references (parkingId is one of the read paths).
    const ids=(await pool.query(`SELECT id,state#>>'{record,kind}' kind FROM climbing.records`)).rows as {id:string;kind:string}[];
    const sector=ids.find(r=>r.kind==='SECTOR')!.id,target=ids.find(r=>r.kind==='BOULDER')!.id;
    await pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,parkingId}',to_jsonb($2::text)) WHERE id=$1`,[sector,target]);
    const after=await references();
    expect(after.some(r=>r.t==='s'&&r.record_id===sector&&r.target_id===target)).toBe(true);
    expect(after.filter(r=>r.record_id!==sector)).toEqual(before.references.filter(r=>r.record_id!==sector));
  });
});
