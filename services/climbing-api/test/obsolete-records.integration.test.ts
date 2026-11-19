import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {currentTestSchema} from './test-migrations.js';
import {ClimbingStore} from '../src/store.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {ApproachEvidenceLedger} from '../src/approach-ledger.js';
import {ApproachLedgerVerification} from '../src/approach-verification.js';
import {OBSOLETE_RECORDS_ACTOR,CLIMB_OBSOLETE_ACTOR} from '../src/obsolete-records.js';
import {emptySourceFields} from '../src/source-record.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';
import {newSourceRecord,resolveRecordState,RecordStateSchema,type RecordState} from '../../../src/climbing/record-state.js';
import type {RockSuiteClimbDelivery} from '../../../src/climbing/climb-delivery.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('obsolete records in the owner (user decision 2026-11-19)',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,ledger:ClimbLedger,database:string;
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('An isolated climbing_test database is required');
    admin=new pg.Pool({connectionString});database='obsolete_test_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    ledger=new ClimbLedger(pool,store,{verify:vi.fn(async()=>({verified:true}))},new ApproachLedgerVerification(new ApproachEvidenceLedger(pool)));
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const named=(prefix:string)=>JSON.parse(JSON.stringify(preparedDelivery(),(_key,value)=>typeof value==='string'&&
    ['climb','rock','sector','area','region'].includes(value)?prefix+value:value)) as RockSuiteClimbDelivery;
  const next=(p:RockSuiteClimbDelivery)=>({...structuredClone(p),revision:p.revision+1,previousRevisionId:p.revisionId,
    idempotencyKey:randomUUID(),revisionId:randomUUID(),records:p.records.map(r=>({...structuredClone(r),revision:r.revision+1}))});
  const states=async(ids:readonly string[])=>new Map((await pool.query<{id:string;state:unknown}>('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',
    [ids])).rows.map(row=>[row.id,RecordStateSchema.parse(row.state)]));

  it('marks a delivered climb on its producer\'s notice, applies each generation once, and clears on the next delivery, even unchanged',async()=>{
    const p=named('obs-');await ledger.receive(p);
    const ids=p.records.map(r=>r.id);
    const notice={contract:'rocksuite.climb-obsolete.v1',schemaVersion:1,sourceId:p.sourceId,climbIds:[p.climbId,'obs-never-delivered'],
      producerGeneration:'engine-g1',reason:'Access reading v3',issuedAt:new Date(Date.now()+1000).toISOString()};
    expect(await store.climbObsoleteNotice(notice)).toMatchObject({contract:'rocksuite.climb-obsolete-receipt.v1',
      marked:[{climbId:p.climbId,records:ids.length}],notDelivered:['obs-never-delivered'],replayed:[],alreadyCurrent:[]});
    const marked=await states(ids);
    for(const state of marked.values()){
      expect(state.record.obsolete).toMatchObject({reason:'PRODUCER_UPDATE',producerGeneration:'engine-g1',detail:'Access reading v3',sourceIds:[p.sourceId]});
      expect(state.record.stage).not.toBe('ARCHIVED');
    }
    expect((await pool.query("SELECT count(*)::int n FROM climbing.changes WHERE actor=$1 AND operation='CLIMB_DELIVERY'",[CLIMB_OBSOLETE_ACTOR])).rows[0].n).toBe(ids.length);
    // The same announcement again changes nothing.
    expect(await store.climbObsoleteNotice(notice)).toMatchObject({marked:[],replayed:[p.climbId]});
    expect([...(await states(ids)).values()].map(s=>s.record.revision)).toEqual([...marked.values()].map(s=>s.record.revision));
    // The climb's next delivery carries everything again: every mark is gone.
    await ledger.receive(next(p));
    for(const state of (await states(ids)).values()){expect(state.record.obsolete).toBeUndefined();expect(state.producerMarks).toBeUndefined();}
    // An answered announcement never comes back; one older than the delivery finds it already current.
    expect(await store.climbObsoleteNotice(notice)).toMatchObject({marked:[],replayed:[p.climbId]});
    expect(await store.climbObsoleteNotice({...notice,producerGeneration:'engine-g0',issuedAt:new Date(Date.now()-60_000).toISOString()}))
      .toMatchObject({marked:[],alreadyCurrent:[p.climbId]});
    await expect(store.climbObsoleteNotice({...notice,producerGeneration:'engine-g2',issuedAt:new Date(Date.now()+3_600_000).toISOString()}))
      .rejects.toThrow('notice_issued_in_future');
  });

  it('marks what only the retired pipeline holds, never what a current delivery uses, and clears by itself',async()=>{
    const legacySource=randomUUID();
    const legacy=(id:string,kind:'PARKING'|'APPROACH'):RecordState=>newSourceRecord(id,{key:`climbing_ingest:${legacySource}:${randomUUID()}`,revision:1,withdrawn:false,
      fields:{...emptySourceFields(kind,'Place P2'),sources:[{sourceId:legacySource,subjectId:randomUUID()}]},claimIds:[]});
    const p2='legacy-p2-'+randomUUID();
    const insert=async(state:RecordState)=>pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[state.record.id,state.record.revision,JSON.stringify(state)]);
    await insert(legacy(p2,'PARKING'));
    // A record a current delivery uses, whose own content only the old pipeline holds now: still current.
    const p=named('used-');await ledger.receive(p);
    const used=(await states(['used-sector'])).get('used-sector')!;
    const reheld={...used,contributions:[...used.contributions.map(c=>({...c,withdrawn:true,revision:c.revision+1})),
      {key:`climbing_ingest:${legacySource}:${randomUUID()}`,revision:1,withdrawn:false,fields:used.contributions[0]!.fields,claimIds:[]}]};
    const rewritten={...reheld,record:resolveRecordState(reheld)};
    await pool.query('UPDATE climbing.records SET revision=$2,state=$3 WHERE id=$1',[used.record.id,rewritten.record.revision,JSON.stringify(rewritten)]);

    const preview=await store.obsoleteRecords({apply:false});
    expect(preview.mutationId).toBeNull();
    expect(preview.entries.filter(e=>[p2,'used-sector'].includes(e.id))).toEqual([expect.objectContaining({id:p2,change:'MARKED',kind:'PARKING'})]);
    expect((await states([p2])).get(p2)!.record.obsolete).toBeUndefined(); // a preview writes nothing
    const applied=await store.obsoleteRecords({apply:true});
    expect(applied.mutationId).toEqual(expect.any(String));
    const after=await states([p2,'used-sector']);
    expect(after.get(p2)!.record.obsolete).toMatchObject({reason:'LEGACY_PIPELINE',sourceIds:[legacySource]});
    expect(after.get('used-sector')!.record.obsolete).toBeUndefined();
    expect((await pool.query("SELECT count(*)::int n FROM climbing.changes WHERE actor=$1 AND record_id=$2 AND operation='SOURCE_WITHDRAWAL'",
      [OBSOLETE_RECORDS_ACTOR,p2])).rows[0].n).toBe(1);
    expect((await store.obsoleteRecords({apply:true})).mutationId).toBeNull();
  });
});
