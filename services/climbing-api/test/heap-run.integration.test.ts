import {currentTestSchema} from './test-migrations.js';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {preparedDelivery as completeDelivery} from '../../../test/fixtures/climb-delivery.js';
import type {RockSuiteClimbDelivery} from '../../../src/climbing/climb-delivery.js';
import {newHumanRecord} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {ApproachEvidenceLedger} from '../src/approach-ledger.js';
import {ApproachLedgerVerification} from '../src/approach-verification.js';

// The r2101 heap run (e7 2026-11-21, after r2100 was rolled back at heapUsed 917 MiB): one fixed sequence of 20
// deliveries interleaved with another writer and snapshot builds over a live-sized graph (~8k states), heapUsed after a
// forced GC at every step. The same file runs unchanged in the r292, r2100 and r2101 test images. Only with HEAP_RUN=1.
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString&&process.env.HEAP_RUN==='1'?describe:describe.skip)('heap under interleaved writes',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,ledger:ClimbLedger,database:string;
  const proof={verify:vi.fn(async()=>({verified:true}))},actor={id:'synthetic-editor',decisionId:'synthetic-decision'};
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(url.hostname!=='127.0.0.1'||url.pathname!=='/climbing_test')throw Error('An isolated database is required');
    admin=new pg.Pool({connectionString});database='heap_run_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    const directory=new URL('../../../db/climbing/',import.meta.url);
    for(const name of (await readdir(directory)).filter(n=>/^\d+_.*\.sql$/u.test(n)).sort())await pool.query(await readFile(new URL(name,directory),'utf8'));
    await currentTestSchema(pool);
    // A live-sized graph: region > area > sector > 400 boulders > 7,596 problems, ~6 KB of state each, one change row each.
    const ids:string[]=[],states:unknown[]=[];
    const add=(kind:'REGION'|'AREA'|'SECTOR'|'BOULDER'|'PROBLEM',id:string,parentId:string|null)=>{
      ids.push(id);states.push(newHumanRecord({...emptySourceFields(kind,id),id,revision:1,parentId,description:`${kind} ${id} `+'x'.repeat(4000)} as never));};
    add('REGION','heap-region',null);add('AREA','heap-area','heap-region');add('SECTOR','heap-sector','heap-area');
    for(let b=0;b<400;b++)add('BOULDER',`heap-boulder-${b}`,'heap-sector');
    for(let p=0;ids.length<8000;p++)add('PROBLEM',`heap-problem-${p}`,`heap-boulder-${p%400}`);
    for(let i=0;i<ids.length;i+=500){const chunkIds=ids.slice(i,i+500),chunk=states.slice(i,i+500).map(s=>JSON.stringify(s));
      await pool.query('INSERT INTO climbing.records(id,revision,state) SELECT id,1,state::jsonb FROM unnest($1::text[],$2::text[]) AS t(id,state)',[chunkIds,chunk]);
      await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        SELECT id,1,'CREATE','synthetic-editor','synthetic',gen_random_uuid(),state::jsonb FROM unnest($1::text[],$2::text[]) AS t(id,state)`,[chunkIds,chunk]);}
    store=new ClimbingStore(pool);ledger=new ClimbLedger(pool,store,proof,new ApproachLedgerVerification(new ApproachEvidenceLedger(pool)));
  },300_000);
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const next=(p:RockSuiteClimbDelivery)=>({...structuredClone(p),revision:p.revision+1,previousRevisionId:p.revisionId,
    idempotencyKey:randomUUID(),revisionId:randomUUID(),records:p.records.map(r=>({...structuredClone(r),revision:r.revision+1}))});
  it('reports heapUsed after every step of 20 interleaved deliveries',async()=>{
    const gc=(globalThis as {gc?:()=>void}).gc;if(!gc)throw Error('Run with --expose-gc');
    const held=()=>(store as unknown as {heldSnapshotGraphs?:()=>number}).heldSnapshotGraphs?.()??null;
    const samples:{step:string;heapUsedMiB:number;held:number|null}[]=[];
    const sample=(step:string)=>{gc();gc();const s={step,heapUsedMiB:Math.round(process.memoryUsage().heapUsed/1048576),held:held()};samples.push(s);console.log('HEAP '+JSON.stringify(s));};
    let delivery=completeDelivery();sample('seeded');
    await ledger.receive(delivery);sample('delivery 0');await store.assemblySnapshotTagged(delivery.sourceId);sample('build 0');
    for(let i=1;i<=20;i++){
      delivery=next(delivery);delivery.records.find(r=>r.id===delivery.climbId)!.fields.description=`Delivery ${i}`;
      await ledger.receive(delivery);sample(`delivery ${i}`);
      if(i%2===0){const r=await store.record(`heap-problem-${i}`,['PUBLIC']);
        await store.edit(actor,r.id,{mutationId:randomUUID(),expectedRevision:r.revision,patch:{description:`Edited ${i}`},reset:[]});sample(`edit ${i}`);}
      const built=await store.assemblySnapshotTagged(delivery.sourceId);sample(`build ${i} reused=${built.timings.graphReused} followed=${(built.timings as {graphFollowedWrite?:boolean}).graphFollowedWrite??'n/a'}`);
    }
    const peak=Math.max(...samples.map(s=>s.heapUsedMiB)),maxHeld=Math.max(...samples.map(s=>s.held??0));
    console.log('HEAP-SUMMARY '+JSON.stringify({peakMiB:peak,seededMiB:samples[0]!.heapUsedMiB,lastMiB:samples.at(-1)!.heapUsedMiB,maxHeld}));
    if(samples[0]!.held!==null)expect(maxHeld).toBeLessThanOrEqual(1);
  },600_000);
});
