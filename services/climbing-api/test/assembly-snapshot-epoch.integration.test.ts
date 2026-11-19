import {beforeAll,afterAll,expect,it,describe} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {AssemblySnapshots} from '../src/assembly-snapshots.js';
import {currentTestSchema} from './test-migrations.js';
import {ClimbingRecordSchema} from '../../../src/climbing/model.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
const suite=connectionString?describe:describe.skip;
suite('the assembly snapshot epoch (migration 027)',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-editor',decisionId:'synthetic-platform-decision'};
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('An isolated climbing_test database is required');
    admin=new pg.Pool({connectionString});database='epoch_test_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const epoch=async()=>BigInt(await store.snapshotEpoch());
  const region=(id:string)=>ClimbingRecordSchema.parse({id,revision:0,kind:'REGION',parentId:null,name:'Synthetic region',description:'',visibility:'PUBLIC',
    stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});

  it('stays put across reads and moves once per committed write to records, aliases and climb heads, by any path',async()=>{
    const id=randomUUID();await store.create(actor,randomUUID(),region(id));
    const start=await epoch();
    await store.assemblySnapshot(randomUUID());await pool.query('SELECT count(*) FROM climbing.records');
    expect(await epoch()).toBe(start);
    // Migration-style and maintenance writes outside mutate(): a direct row update moves it, once per transaction.
    await pool.query('UPDATE climbing.records SET state=state WHERE id=$1',[id]);
    expect(await epoch()).toBe(start+1n);
    await pool.query('BEGIN');
    await pool.query('UPDATE climbing.records SET state=state WHERE id=$1',[id]);await pool.query('UPDATE climbing.records SET state=state WHERE id=$1',[id]);
    await pool.query('COMMIT');
    expect(await epoch()).toBe(start+2n);
    const alias='tool:'+randomUUID();
    await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2)',[alias,id]);expect(await epoch()).toBe(start+3n);
    await pool.query('DELETE FROM climbing.aliases WHERE alias=$1',[alias]);expect(await epoch()).toBe(start+4n);
    // A rolled-back write leaves it where it was.
    await pool.query('BEGIN');await pool.query('UPDATE climbing.records SET state=state WHERE id=$1',[id]);await pool.query('ROLLBACK');
    expect(await epoch()).toBe(start+4n);
    // Climb heads carry the same deferred, once-per-transaction trigger (a head row needs a full delivery to write).
    const triggers=(await pool.query(`SELECT c.relname,t.tgname,t.tgdeferrable,t.tginitdeferred FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      WHERE t.tgname LIKE 'snapshot_epoch_%' AND NOT t.tgisinternal ORDER BY 1,2`)).rows;
    expect(triggers).toEqual(['aliases','climb_heads','records'].flatMap(table=>[
      {relname:table,tgname:'snapshot_epoch_'+table,tgdeferrable:true,tginitdeferred:true},
      {relname:table,tgname:'snapshot_epoch_'+table+'_truncate',tgdeferrable:false,tginitdeferred:false}]));
  });
  it('moves when a media publication arrives, so complete flags are never served stale',async()=>{
    const snapshots=new AssemblySnapshots(store,'commit-test'),source=randomUUID(),place=randomUUID();
    await store.create(actor,randomUUID(),region(place));
    const before=await snapshots.get(source);
    const content={provider:'ROCKDEV' as const,placeId:place,revision:'1',assetIds:[],media:[]};
    const now=Date.now(),proof={requestId:randomUUID(),content,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString(),proofSha256:'0'.repeat(64)};
    await store.syncProviderMedia(content,async()=>proof as never);
    const after=await snapshots.get(source,before.etag);
    expect(after.status).toBe(200);expect(after.etag).not.toBe(before.etag);
  });
  it('moves for an owner write in another source, so every source tag changes',async()=>{
    const snapshots=new AssemblySnapshots(store,'commit-test'),source=randomUUID();
    const first=await snapshots.get(source);
    expect((await snapshots.get(source,first.etag)).status).toBe(304);
    const id=randomUUID();
    await store.create(actor,randomUUID(),region(id));
    const after=await snapshots.get(source,first.etag);
    expect(after.status).toBe(200);expect(after.etag).not.toBe(first.etag);
    // An alias written directly, as a merge tool would, moves it too.
    await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2)',['tool:'+randomUUID(),id]);
    expect((await snapshots.get(source,after.etag)).status).toBe(200);
  });
  it('reads the epoch in the same snapshot as the body it names',async()=>{
    const before=await store.snapshotEpoch();
    const {epoch:seen}=await store.assemblySnapshotWithEpoch(randomUUID());
    expect(seen).toBe(before);
    const id=randomUUID();await store.create(actor,randomUUID(),region(id));
    const created=await store.snapshotEpoch();expect(BigInt(created)).toBeGreaterThan(BigInt(seen));
    // A direct row update, as a backfill would write it, moves it again.
    await pool.query('UPDATE climbing.records SET state=state WHERE id=$1',[id]);
    expect(BigInt(await store.snapshotEpoch())).toBeGreaterThan(BigInt(created));
  });
});
