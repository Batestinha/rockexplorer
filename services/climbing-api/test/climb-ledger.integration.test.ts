import {currentTestSchema} from './test-migrations.js';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {DELIVERY_PAGE_BYTES} from '../../../src/climbing/delivery-pages.js';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {preparedDelivery as completeDelivery} from '../../../test/fixtures/climb-delivery.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {missingClimbElements,type RockSuiteClimbDelivery} from '../../../src/climbing/climb-delivery.js';
import {newHumanRecord} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {withdrawSource} from '../src/withdraw-source.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('RockSuite acceptance and reconciliation',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,ledger:ClimbLedger,database:string;
  const proof={verify:vi.fn(async()=>({verified:true}))},actor={id:'synthetic-editor',decisionId:'synthetic-decision'};
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(url.hostname!=='127.0.0.1'||url.pathname!=='/climbing_test')throw Error('An isolated database is required');
    admin=new pg.Pool({connectionString});database='climb_delivery_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    const directory=new URL('../../../db/climbing/',import.meta.url);
    for(const name of (await readdir(directory)).filter(n=>/^\d+_.*\.sql$/u.test(n)).sort()){
      if(name==='018_rocksuite_climbs.sql'){
        for(const [id,kind,parentId] of [['legacy-region','REGION',null],['legacy-area','AREA','legacy-region'],['legacy-sector','SECTOR','legacy-area'],['legacy-rock','BOULDER','legacy-sector'],['legacy-problem','PROBLEM','legacy-rock']] as const){
          const state=newHumanRecord({...emptySourceFields(kind,id),id,revision:1,parentId});
          const historical=JSON.parse(JSON.stringify(state,(key,value)=>key==='kind'&&value==='BOULDER'?'LOW_CLIFF':value));
          await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,historical]);
          await pool.query("INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state) VALUES($1,1,'CREATE','synthetic-editor','synthetic', $2,$3)",[id,randomUUID(),historical]);
        }
      }
      await pool.query(await readFile(new URL(name,directory),'utf8'));
    }
    await currentTestSchema(pool);store=new ClimbingStore(pool);ledger=new ClimbLedger(pool,store,proof);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const next=(p:RockSuiteClimbDelivery)=>({...structuredClone(p),revision:p.revision+1,previousRevisionId:p.revisionId,
    idempotencyKey:randomUUID(),revisionId:randomUUID(),records:p.records.map(r=>({...structuredClone(r),revision:r.revision+1}))});

  it('publishes a paged contribution only after every hash-bound piece is present',async()=>{
    const payload=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'paged-'+v:v)) as RockSuiteClimbDelivery;
    payload.idempotencyKey=randomUUID();
    for(const r of payload.records)r.fields.description+='x'.repeat(60000);
    const bytes=Buffer.from(JSON.stringify(payload)),digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
    const binding={idempotencyKey:payload.idempotencyKey,payloadSha256:canonicalHash(payload),wireSha256:digest(bytes),pageCount:Math.ceil(bytes.length/DELIVERY_PAGE_BYTES)};
    const pages=Array.from({length:binding.pageCount},(_,index)=>{const part=bytes.subarray(index*DELIVERY_PAGE_BYTES,(index+1)*DELIVERY_PAGE_BYTES);
      return {contract:'rocksuite.delivery-page.v1',...binding,index,sha256:digest(part),data:part.toString('base64')};});
    expect(pages.length).toBeGreaterThan(1);await Promise.all([ledger.stagePage(pages[1]),ledger.stagePage(pages[1])]);
    const commit={contract:'rocksuite.delivery-commit.v1',...binding};
    await expect(ledger.commitPages(commit)).rejects.toThrow('delivery_pages_incomplete');
    expect(await ledger.receipt(binding.idempotencyKey,binding.payloadSha256)).toBeUndefined();
    await expect(ledger.stagePage({...pages[1],wireSha256:'1'.repeat(64)})).rejects.toThrow('delivery_page_binding');
    for(const page of pages)await ledger.stagePage(page);
    const accepted=await ledger.commitPages(commit);expect(await ledger.commitPages(commit)).toEqual(accepted);
    expect((await pool.query('SELECT 1 FROM climbing.delivery_pages WHERE id=$1',[binding.idempotencyKey])).rowCount).toBe(0);
  });
  it('withdraws a source atomically through audited revisions and rejects a stale preview',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_key,value)=>typeof value==='string'&&['climb','rock','sector','area','region'].includes(value)?'reset-'+value:value)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    const mutation=randomUUID(),reason='Synthetic source rebuild',preview=await withdrawSource(pool,p.sourceId,mutation,reason);
    expect(preview.applied).toBe(false);expect(preview.changes).toHaveLength(5);
    await expect(withdrawSource(pool,p.sourceId,mutation,reason,'0'.repeat(64))).rejects.toThrow('snapshot changed');
    const result=await withdrawSource(pool,p.sourceId,mutation,reason,preview.planSha256);expect(result.applied).toBe(true);
    expect(await withdrawSource(pool,p.sourceId,mutation,reason,preview.planSha256)).toMatchObject({replayed:true});
    const rows=(await pool.query("SELECT state FROM climbing.records WHERE id=ANY($1::text[])",[p.records.map(r=>r.id)])).rows;
    expect(rows.every(r=>r.state.record.stage==='ARCHIVED'&&r.state.record.revision===2)).toBe(true);
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:0});
    expect((await pool.query("SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1 AND operation='SOURCE_WITHDRAWAL'",[mutation])).rows[0].n).toBe(5);
  });
  it('recalls only selected imports, preserves neighbours and history, and binds the selection on replay',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_key,value)=>typeof value==='string'&&['climb','rock','sector','area','region'].includes(value)?'recall-'+value:value)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    const neighbour=structuredClone(p);neighbour.climbId='recall-neighbour';neighbour.idempotencyKey=randomUUID();neighbour.revisionId=randomUUID();
    neighbour.records=neighbour.records.map(r=>r.id===p.climbId?{...r,id:neighbour.climbId,aliases:[neighbour.climbId]}:r);
    await ledger.receive(neighbour);
    const mutation=randomUUID(),reason='Legacy import fails current physical position requirements',ids=[p.climbId];
    const preview=await withdrawSource(pool,p.sourceId,mutation,reason,undefined,ids);
    expect(preview.changes.map(c=>c.id)).toEqual(ids);
    await expect(withdrawSource(pool,p.sourceId,mutation,reason,preview.planSha256,[neighbour.climbId])).rejects.toThrow('snapshot changed');
    await withdrawSource(pool,p.sourceId,mutation,reason,preview.planSha256,ids);
    expect(await withdrawSource(pool,p.sourceId,mutation,reason,preview.planSha256,ids)).toMatchObject({replayed:true});
    await expect(withdrawSource(pool,p.sourceId,mutation,reason,preview.planSha256)).rejects.toThrow('identity conflict');
    await expect(store.record(p.climbId,['PUBLIC'])).rejects.toThrow('unavailable');
    expect((await store.record(neighbour.climbId,['PUBLIC'])).stage).not.toBe('ARCHIVED');
    expect((await store.record('recall-rock',['PUBLIC'])).stage).not.toBe('ARCHIVED');
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1});
    expect(await ledger.receipt(p.idempotencyKey,canonicalHash(p))).toBeTruthy();
    const replica=await store.replica('rockdev-cache','0',250);
    expect(replica.entries.find(r=>r.id===p.climbId)?.available).toBe(false);
    expect(replica.entries.find(r=>r.id===neighbour.climbId)?.available).toBe(true);
  });
  const withdraw=(p:RockSuiteClimbDelivery)=>({...next(p),operation:'WITHDRAW' as const,approvals:[],
    withdrawal:{kind:'SOURCE_RETIRED' as const,requestId:randomUUID(),actorId:randomUUID(),reason:'Synthetic retirement'},
    releaseContextIds:p.records.filter(r=>r.id!==p.climbId).map(r=>r.id)});
  it('accepts atomically, reconciles lost acknowledgements without new proof, and counts identities once',async()=>{
    const p=completeDelivery(),receipt=await ledger.receive(p);
    expect((await store.assemblySnapshot(p.sourceId)).records).toHaveLength(5);
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1,complete:0,incomplete:1});
    const calls=proof.verify.mock.calls.length;
    proof.verify.mockRejectedValueOnce(Error('Producer now unavailable'));
    expect(await ledger.receive(p)).toEqual(receipt);
    expect(await ledger.receipt(p.idempotencyKey,canonicalHash(p))).toEqual(receipt);
    expect(proof.verify).toHaveBeenCalledTimes(calls);
    const failed=next(p);await expect(ledger.receive(failed)).rejects.toThrow('Producer now unavailable');
    expect((await store.record(p.climbId,['PUBLIC'])).revision).toBe(1);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.climb_deliveries WHERE source_id=$1',[p.sourceId])).rows[0].n).toBe(1);
    const revision=next(p);revision.records.find(r=>r.id===p.climbId)!.fields.description='Later enrichment';
    await ledger.receive(revision);expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1});
    // A neighbour reuses context; withdrawing one climb must retain it.
    const neighbour=structuredClone(p);neighbour.climbId='neighbour';neighbour.idempotencyKey=randomUUID();neighbour.revisionId=randomUUID();
    neighbour.records=revision.records.map(r=>r.id==='climb'?{...structuredClone(r),id:'neighbour',aliases:['neighbour'],revision:1}:structuredClone(r));
    await ledger.receive(neighbour);await ledger.receive(withdraw(revision));
    expect((await store.record('sector',['PUBLIC'])).stage).not.toBe('ARCHIVED');
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1});
    // Human work remains after the last source withdrawal.
    const current=await store.record('neighbour',['PUBLIC']);
    await store.edit(actor,current.id,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{description:'Human field notes'},reset:[]});
    await ledger.receive(withdraw(neighbour));
    expect((await store.record('neighbour',['PUBLIC'])).description).toBe('Human field notes');
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:0});
  });
  it('refuses Raw Facts and invalid context without creating any supporting records',async()=>{
    const p=completeDelivery();p.sourceId=randomUUID();p.records[0]!.id='orphan';
    await expect(ledger.receive({...p,facts:[]})).rejects.toThrow();
    expect((await pool.query("SELECT count(*)::int n FROM climbing.records WHERE id='orphan'")).rows[0].n).toBe(0);
  });
  it('counts an unnamed problem on a positioned rock once, then enriches the same identity',async()=>{
    const p=completeDelivery(),c=p.records.at(-1)!,rock=p.records.find(r=>r.id==='rock')!;
    rock.id='unnamed-rock';rock.aliases=[rock.id];
    c.id='unnamed-located';c.aliases=[c.id];p.climbId=c.id;
    c.fields.name='';c.fields.parentId=rock.id;c.fields.spatial={point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]};c.fields.media=[];
    c.fields.climb={schemaVersion:1,ownership:'ROCK',sectorId:'sector',areaId:'area',regionId:'region',rockId:rock.id,routeId:null,drawings:[],omissions:[],
      locationHint:{description:'Pedra do Urso, Sector Tubarão',evidenceIds:c.evidenceIds}};
    const assessmentId=randomUUID();p.assembly.assessmentIds.push(assessmentId);
    c.fields.climb.omissions=missingClimbElements({...c.fields,id:c.id,revision:1}).map(element=>({element,reason:'Verified source absence',sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,assessmentId,evidenceSha256:'b'.repeat(64)}));
    const receipt=await ledger.receive(p);expect(receipt.complete).toBe(false);
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1,complete:0,incomplete:1});
    const enriched=next(p),enrichedClimb=enriched.records.find(r=>r.id===c.id)!;enrichedClimb.fields.name='Later established name';
    enrichedClimb.fields.climb!.omissions=enrichedClimb.fields.climb!.omissions.filter(o=>o.element!=='name');
    await ledger.receive(enriched);expect(await ledger.receive(p)).toEqual(receipt);
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1});
    expect(await store.record(c.id,['PUBLIC'])).toMatchObject({name:'Later established name'});
  });
  it('keeps human edits available while a producer proof is slow',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_key,value)=>typeof value==='string'&&['climb','rock','sector','area','region'].includes(value)?'slow-'+value:value)) as RockSuiteClimbDelivery;
    p.sourceId=randomUUID();for(const r of p.records)r.fields.sources=r.fields.sources.map(s=>({...s,sourceId:p.sourceId}));
    for(const r of p.records)for(const m of r.fields.media)if(m.preparation)m.preparation.sourceId=p.sourceId;
    let release!:()=>void,started!:()=>void;
    const held=new Promise<void>(resolve=>{release=resolve;}),checking=new Promise<void>(resolve=>{started=resolve;});
    const delayed=new ClimbLedger(pool,store,{verify:async()=>{started();await held;return {verified:true};}});
    const delivery=delayed.receive(p);await checking;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const current=await store.record('legacy-region',['PUBLIC']);
      await Promise.race([store.edit(actor,current.id,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{description:'An edit during proof lookup'},reset:[]}),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Proof lookup blocked a human edit')),3000);})]);
    }finally{if(timer)clearTimeout(timer);release();await delivery;}
  });
  it('migrates existing low cliffs to boulders without changing identities, children or historical snapshots',async()=>{
    expect(await store.record('legacy-rock',['PUBLIC'])).toMatchObject({id:'legacy-rock',kind:'BOULDER',revision:2});
    expect(await store.record('legacy-problem',['PUBLIC'])).toMatchObject({parentId:'legacy-rock'});
    expect((await pool.query("SELECT state#>>'{record,kind}' kind FROM climbing.changes WHERE record_id='legacy-rock' AND revision=1")).rows[0].kind).toBe('LOW_CLIFF');
    await expect(pool.query("UPDATE climbing.records SET state=jsonb_set(state,'{record,kind}','\"LOW_CLIFF\"') WHERE id='legacy-rock'")).rejects.toThrow('retired record kind');
  });
  it('keeps explicit climb ancestry coherent when an editor moves its rock',async()=>{
    const rock=await store.record('rock',['PUBLIC']);
    await store.edit(actor,rock.id,{mutationId:randomUUID(),expectedRevision:rock.revision,patch:{parentId:'legacy-sector'},reset:[]});
    expect(await store.record('neighbour',['PUBLIC'])).toMatchObject({parentId:rock.id,climb:{sectorId:'legacy-sector',areaId:'legacy-area',regionId:'legacy-region'}});
  });
  it('reconciles canonical imports after a merge while preserving both immutable receipts',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_key,value)=>typeof value==='string'&&['climb','rock','sector','area','region'].includes(value)?'merge-'+value:value)) as RockSuiteClimbDelivery;
    const receipt=await ledger.receive(p),other=structuredClone(p);
    other.climbId='merge-duplicate';other.revisionId=randomUUID();other.idempotencyKey=randomUUID();
    other.records=other.records.map(r=>r.id===p.climbId?{...r,id:other.climbId,aliases:[other.climbId]}:r);
    const otherReceipt=await ledger.receive(other);
    await pool.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN CREATE ROLE climbing_runtime NOLOGIN; END IF; END $$");
    const grants=(await readFile(new URL('../../../ops/climbing/runtime-grants.sql',import.meta.url),'utf8'))
      .replaceAll('ON DATABASE climbing',`ON DATABASE ${database}`);
    await pool.query(grants);
    const runtimeUrl=new URL(connectionString!);runtimeUrl.pathname='/'+database;
    const runtime=new pg.Pool({connectionString:runtimeUrl.href,options:'-c role=climbing_runtime -c jit=off'});
    try{
      await new ClimbingStore(runtime).merge(actor,{mutationId:randomUUID(),sourceId:other.climbId,targetId:p.climbId,expectedSourceRevision:1,expectedTargetRevision:1,choices:{}});
    }finally{await runtime.end();}
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1,complete:0});
    const owner=await store.assemblySnapshot(p.sourceId);
    expect(owner.heads).toHaveLength(1);expect(owner.heads[0].climb_id).toBe(p.climbId);
    expect(owner.aliases).toContainEqual([other.climbId,p.climbId]);
    expect(await ledger.receipt(p.idempotencyKey,canonicalHash(p))).toEqual(receipt);
    expect(await ledger.receipt(other.idempotencyKey,canonicalHash(other))).toEqual(otherReceipt);
  });
});
