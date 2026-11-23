import {currentTestSchema} from './test-migrations.js';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {DELIVERY_PAGE_BYTES} from '../../../src/climbing/delivery-pages.js';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {ClimbLedger} from '../src/climb-ledger.js';
import {clearMigrationCorrections} from '../src/clear-migration-corrections.js';
import {preparedDelivery as completeDelivery} from '../../../test/fixtures/climb-delivery.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {missingClimbElements,type RockSuiteClimbDelivery} from '../../../src/climbing/climb-delivery.js';
import {newHumanRecord,newSourceRecord} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {withdrawSource} from '../src/withdraw-source.js';
import {applySketchParkings} from '../src/sketch-parkings.js';
import {ApproachEvidenceLedger} from '../src/approach-ledger.js';
import {ApproachLedgerVerification} from '../src/approach-verification.js';
import {canonicalJson} from '../../../dist/map/canonical-json.js';
import {approachLength} from '../../../src/climbing/approach-network.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('RockSuite acceptance and reconciliation',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,ledger:ClimbLedger,database:string,approaches:ApproachLedgerVerification;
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
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    approaches=new ApproachLedgerVerification(new ApproachEvidenceLedger(pool),undefined,payload=>store.unchangedSupport(payload));ledger=new ClimbLedger(pool,store,proof,approaches);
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
  it('accepts unverified readings only with the flag on, keeps when each mark was first received, and clears on CONFIRM',async()=>{
    // Unverified readings (2.6.0, user decision 2026-11-20): off by default, a marking delivery stays with its producer.
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'unverified-'+v:v)) as RockSuiteClimbDelivery;
    const climb=p.records.find(r=>r.id===p.climbId)!;
    climb.fields.grade={system:'Font',value:'6A'};climb.unverified=[{field:'grade',reason:'SETTLED_UNREVIEWED'}];
    await expect(ledger.receive(p)).rejects.toThrow('unverified_readings_disabled');
    await expect(store.record(p.climbId,['PUBLIC'])).rejects.toThrow('unavailable');
    const marking=new ClimbLedger(pool,store,proof,approaches,{unverifiedReadings:true});
    await marking.receive(p);
    const first=await store.record(p.climbId,['PUBLIC']);
    expect(first.verification?.unverified).toEqual([expect.objectContaining({field:'grade',reason:'SETTLED_UNREVIEWED',sourceIds:[p.sourceId]})]);
    await marking.receive(next(p));
    const second=await store.record(p.climbId,['PUBLIC']);
    expect(second.verification?.unverified[0]!.since).toBe(first.verification!.unverified[0]!.since);
    const confirmed=await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'CONFIRM',id:p.climbId,expectedRevision:second.revision,paths:[{field:'grade'}]}]});
    expect(confirmed.records[0]!.verification).toBeUndefined();
    const audit=await store.unverifiedAudit();
    expect(audit.failures).toEqual([]);expect(audit.ok).toBe(true);
  });
  it('adds a same-book source\'s sectors to a parking another source prints, refuses stale or invented copies, and marks drawn parkings',async()=>{
    // Core 2.6.6, user decisions 2026-11-20: Purgatório's "park P1/P2" is printed only on the FHM excerpt's Tapada page; a
    // parking the guide only draws is delivered at SKETCH precision once every reader shows it estimated.
    const named=(prefix:string,shared:Record<string,string>={})=>JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>
      typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?shared[v]??prefix+v:v)) as RockSuiteClimbDelivery;
    const point={type:'Point' as const,coordinates:[-9.31,38.71]};
    const printing=named('printed-'),evidence=randomUUID();
    printing.records.push({id:'printed-parking',revision:1,aliases:['printed-parking'],replaces:[],evidenceIds:[evidence],
      fields:{...emptySourceFields('PARKING','P1'),parentId:'printed-area',sectorIds:['printed-sector'],sources:[{sourceId:printing.sourceId,subjectId:randomUUID()}],
        spatial:{point,footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:20,evidenceIds:[evidence]}}});
    await ledger.receive(printing);
    const shown=await store.record('printed-parking',['PUBLIC']);
    const naming=named('naming-',{area:'printed-area',region:'printed-region'});
    const copy=(id:string)=>({id,revision:1,aliases:[],replaces:[],evidenceIds:[randomUUID()],assertedFields:['sectorIds' as const],
      fields:{...emptySourceFields('PARKING',shown.name),parentId:'printed-area',sectorIds:['naming-sector'],
        sources:[{sourceId:naming.sourceId,subjectId:randomUUID()}],spatial:shown.spatial}});
    naming.records.push(copy('printed-parking'));
    await ledger.receive(naming);
    const served=await store.record('printed-parking',['PUBLIC']);
    expect(served.sectorIds).toEqual(['printed-sector','naming-sector']);
    expect(served.spatial).toEqual(shown.spatial);expect(served.name).toBe('P1');
    expect(served.sources.map(s=>s.sourceId)).toEqual([printing.sourceId,naming.sourceId]);
    expect(served.sourceResolution?.unresolved).toEqual([]);
    const stale=next(naming);
    stale.records=stale.records.map(r=>r.id==='printed-parking'?{...r,fields:{...r.fields,spatial:{...r.fields.spatial,point:{type:'Point',coordinates:[-9.3,38.7]}}}}:r);
    await expect(ledger.receive(stale)).rejects.toThrow('The shared parking changed after assembly');
    const invented=next(naming);invented.records.push({...copy('invented-parking'),revision:2});
    await expect(ledger.receive(invented)).rejects.toThrow('A shared parking must be one another source prints');
    expect((await store.record('printed-parking',['PUBLIC'])).revision).toBe(served.revision);
    const drawn=named('drawn-'),drawing=randomUUID();
    drawn.records.push({id:'drawn-parking',revision:1,aliases:['drawn-parking'],replaces:[],evidenceIds:[drawing],
      fields:{...emptySourceFields('PARKING','P2'),parentId:'drawn-area',sectorIds:['drawn-sector'],sources:[{sourceId:drawn.sourceId,subjectId:randomUUID()}],
        spatial:{point,footprint:null,precision:'SKETCH',horizontalUncertaintyMetres:60,evidenceIds:[drawing]}}});
    await expect(ledger.receive(drawn)).rejects.toThrow('sketch_parkings_disabled');
    try{
      const sketchParkings=applySketchParkings({CLIMBING_SKETCH_PARKINGS:'on:readers-checked:test'});
      await new ClimbLedger(pool,store,proof,approaches,{sketchParkings}).receive(drawn);
      expect((await store.record('drawn-parking',['PUBLIC'])).parkingEstimate).toEqual({basis:'GUIDE_SKETCH',evidenceIds:[drawing]});
    }finally{applySketchParkings({});}
  });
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
  it('hides a PENDING_COMPLETION climb with its people\'s work kept, and restores it on the next complete revision',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'pending-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    const current=await store.record('pending-climb',['PUBLIC']);
    await store.edit(actor,current.id,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{description:'Sit start on the left'},reset:[]});
    const held={...withdraw(p),withdrawal:{kind:'PENDING_COMPLETION' as const,requestId:randomUUID(),actorId:randomUUID(),reason:'Topo cleanup is not finished'}};
    expect(await ledger.receive(held)).toMatchObject({operation:'WITHDRAW',complete:false});
    await expect(store.record('pending-climb',['PUBLIC'])).rejects.toThrow('unavailable');
    const stored=(await pool.query("SELECT state FROM climbing.records WHERE id='pending-climb'")).rows[0].state;
    expect(stored.corrections.description).toBe('Sit start on the left');expect(stored.pendingCompletion.requestId).toBe(held.withdrawal.requestId);
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:0});
    const back={...structuredClone(p),idempotencyKey:randomUUID(),revision:held.revision+1,revisionId:randomUUID(),previousRevisionId:held.revisionId,
      records:p.records.map(r=>({...structuredClone(r),revision:3})),releaseContextIds:[]};
    await ledger.receive(back);
    const restored=await store.record('pending-climb',['PUBLIC']);
    expect(restored.stage).not.toBe('ARCHIVED');expect(restored.description).toBe('Sit start on the left');
    expect((await pool.query("SELECT state ? 'pendingCompletion' held FROM climbing.records WHERE id='pending-climb'")).rows[0].held).toBe(false);
    expect(await store.importSummary(p.sourceId)).toMatchObject({imported:1});
  });
  // 2.8.9 (e7 2026-11-21): a content-free re-delivery (only bookkeeping differs) bumps no record revision and no change row.
  it('retires a re-delivered sector\'s legacy parking and approach only when nothing else holds them (r2111b)',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'lar-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    const sector=p.records.find(r=>r.fields.kind==='SECTOR')!.id,area=p.records.find(r=>r.fields.kind==='AREA')!.id;
    // The old pipeline's access records: owner-made source_access keys stating this source (Sintra, 2026-11-22).
    const seed=async(kind:'PARKING'|'APPROACH',extra:Record<string,unknown>,corrections:Record<string,unknown>={})=>{
      const id=randomUUID(),key='source_access:'+createHash('sha256').update(id).digest('hex');
      const fields={...emptySourceFields(kind,'Legacy '+kind.toLowerCase()),parentId:area,sources:[{sourceId:p.sourceId,subjectId:id}],...extra};
      const state={...newSourceRecord(id,{key,revision:7,withdrawn:false,fields,claimIds:[]} as never),corrections};
      await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,JSON.stringify({...state,record:{...state.record,revision:1}})]);
      await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$1)',[id]);
      return {id,key,revision:7};
    };
    const parking=await seed('PARKING',{sectorIds:[sector]}),approach=await seed('APPROACH',{sectorId:sector,parkingId:parking.id});
    const lone=await seed('PARKING',{sectorIds:[sector]}),corrected=await seed('APPROACH',{sectorId:sector,parkingId:lone.id},{description:'A person wrote this'});
    const shared=await seed('PARKING',{sectorIds:[sector]}),user=await seed('APPROACH',{sectorId:sector,parkingId:shared.id});
    const stage=async(id:string)=>(await pool.query("SELECT state#>>'{record,stage}' stage FROM climbing.records WHERE id=$1",[id])).rows[0].stage;
    let last=p;const retire=(entries:{id:string;key:string;revision:number}[])=>{last={...next(last),retireLegacyContext:entries};return last;};
    // Refused, nothing written: a person's correction, and a parking another live approach still uses.
    await expect(ledger.receive(retire([corrected]))).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'legacy_access_retained'});
    last=p;await expect(ledger.receive(retire([shared]))).rejects.toMatchObject({name:'ClimbRulesRefusal',reason:'legacy_access_retained'});
    expect(await stage(corrected.id)).not.toBe('ARCHIVED');expect(await stage(shared.id)).not.toBe('ARCHIVED');
    // A stale revision is a 409, as for containers.
    last=p;await expect(ledger.receive(retire([{...approach,revision:6}]))).rejects.toMatchObject({code:'SOURCE_REVISION_CONFLICT'});
    // The parking and its only approach retire together, kept withdrawn (reversible).
    last=p;await ledger.receive(retire([approach,parking]));
    expect(await stage(approach.id)).toBe('ARCHIVED');expect(await stage(parking.id)).toBe('ARCHIVED');
    const held=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[parking.id])).rows[0].state;
    expect(held.contributions).toEqual([expect.objectContaining({key:parking.key,withdrawn:true,revision:8})]);
    expect(await stage(user.id)).not.toBe('ARCHIVED');expect(await stage(shared.id)).not.toBe('ARCHIVED');
  });
  it('keeps every record revision when a re-delivery restates exactly what the owner holds',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'same-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    const ids=p.records.map(r=>r.id);
    const revisions=async()=>(await pool.query('SELECT id,revision::text revision FROM climbing.records WHERE id=ANY($1::text[]) ORDER BY id',[ids])).rows;
    const sequence=async()=>(await pool.query('SELECT coalesce(max(sequence),0)::text s FROM climbing.changes')).rows[0].s;
    const head=async()=>(await pool.query('SELECT revision::text revision FROM climbing.climb_heads WHERE source_id=$1 AND climb_id=$2',[p.sourceId,p.climbId])).rows[0].revision;
    const before=await revisions(),seq=await sequence();
    const same=next(p);await ledger.receive(same);
    expect(await revisions()).toEqual(before);expect(await sequence()).toBe(seq);expect(await head()).toBe(String(same.revision));
    const changed=next(same);changed.records.find(r=>r.id===p.climbId)!.fields.description='Later enrichment';
    await ledger.receive(changed);
    const after=await revisions(),climb=(rows:{id:string;revision:string}[])=>rows.find(r=>r.id===p.climbId)!.revision;
    expect(Number(climb(after))).toBe(Number(climb(before))+1);expect(await head()).toBe(String(changed.revision));
    expect((await store.record(p.climbId,['PUBLIC'])).description).toBe('Later enrichment');
  });
  // 2.8.9 (e7 2026-11-21): one parsed graph per change sequence, shared by every snapshot build at that sequence.
  it('shares one parsed graph across snapshot builds; a delivery hands on the graph it leaves (2.10.0)',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'graph-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    const first=await store.assemblySnapshotTagged(p.sourceId),second=await store.assemblySnapshotTagged(p.sourceId);
    // The delivery staged the graph it left: the first build adopts it, the second reuses it as it stands.
    expect(first.timings.graphFollowedWrite).toBe(true);expect(second.timings.graphReused).toBe(true);expect(second.timings.graphFollowedWrite).toBe(false);
    expect(JSON.stringify(second.value)).toBe(JSON.stringify(first.value));expect(second.tag).toBe(first.tag);
    const changed=next(p);changed.records.find(r=>r.id===p.climbId)!.fields.description='Seen after the write';
    await ledger.receive(changed);
    const third=await store.assemblySnapshotTagged(p.sourceId);
    // The write moved the sequence; since 2.10.0 the delivery staged the graph it left, so this build adopts it.
    expect(third.timings.graphReused).toBe(true);expect(third.timings.graphFollowedWrite).toBe(true);expect(third.tag).not.toBe(first.tag);
    expect(third.value.records.find(r=>r.record.id===p.climbId)!.record.description).toBe('Seen after the write');
  });
  // 2.10.0 (e7 2026-11-21): the shared snapshot graph follows a delivery instead of being parsed again.
  it('lets the snapshot graph follow a delivery, byte-identical to a fresh load',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'follow-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);await store.assemblySnapshotTagged(p.sourceId);
    const changed=next(p);changed.records.find(r=>r.id===p.climbId)!.fields.description='Followed the write';
    await ledger.receive(changed);
    const followed=await store.assemblySnapshotTagged(p.sourceId);
    expect(followed.timings.graphFollowedWrite).toBe(true);expect(followed.timings.graphReused).toBe(true);
    const fresh=await new ClimbingStore(pool).assemblySnapshotTagged(p.sourceId);
    expect(fresh.timings.graphReused).toBe(false);
    expect(JSON.stringify(followed.value)).toBe(JSON.stringify(fresh.value));expect(followed.tag).toBe(fresh.tag);
    expect(followed.value.records.find(r=>r.record.id===p.climbId)!.record.description).toBe('Followed the write');
  });
  // r2101 (2026-11-21): r2100 was rolled back at heapUsed 917 MiB. A staged graph the database moved past (another writer
  // between the delivery and the build) was never dropped, and a delivery parsed while both older graphs were held.
  it('never holds more than one parsed graph under interleaved writes',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'held-'+v:v)) as RockSuiteClimbDelivery;
    const held=()=>store.heldSnapshotGraphs();
    await ledger.receive(p);expect(held()).toBe(1);
    expect((await store.assemblySnapshotTagged(p.sourceId)).timings.graphFollowedWrite).toBe(true);expect(held()).toBe(1);
    // Delivery, then another writer, then a build: the staged graph is stale and is dropped before the fresh parse.
    let revision=next(p);revision.records.find(r=>r.id===p.climbId)!.fields.description='Delivered again';
    await ledger.receive(revision);expect(held()).toBe(1);
    const climb=await store.record(p.climbId,['PUBLIC']);
    await store.edit(actor,climb.id,{mutationId:randomUUID(),expectedRevision:climb.revision,patch:{description:'A person wrote this'},reset:[]});
    const rebuilt=await store.assemblySnapshotTagged(p.sourceId);
    expect(rebuilt.timings).toMatchObject({graphReused:false,graphFollowedWrite:false});expect(held()).toBe(1);
    // Two deliveries, then a build: the first's staged graph never outlives the second; the build adopts the second's.
    for(const text of ['Second','Third']){revision=next(revision);revision.records.find(r=>r.id===p.climbId)!.fields.description=text;
      await ledger.receive(revision);expect(held()).toBe(1);}
    const followed=await store.assemblySnapshotTagged(p.sourceId);
    expect(followed.timings).toMatchObject({graphReused:true,graphFollowedWrite:true});expect(held()).toBe(1);
    // A build running while a delivery commits cannot leave a second graph behind (it re-sets the shared graph mid-delivery).
    revision=next(revision);revision.records.find(r=>r.id===p.climbId)!.fields.description='Fourth';
    await Promise.all([ledger.receive(revision),store.assemblySnapshotTagged(p.sourceId)]);expect(held()).toBeLessThanOrEqual(1);
    const fresh=await new ClimbingStore(pool).assemblySnapshotTagged(p.sourceId),last=await store.assemblySnapshotTagged(p.sourceId);
    expect(JSON.stringify(last.value)).toBe(JSON.stringify(fresh.value));expect(held()).toBe(1);
  });
  // r2110 (b9 2026-11-22): a build that stores its graph while a delivery's stage awaits its queries must not stay held
  // beside the staged graph. Deterministic: the build's store lands between the stage's drop and its assignment.
  it('never leaves the shared graph beside a freshly staged one',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'race-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);await store.assemblySnapshotTagged(p.sourceId);
    const internal=store as unknown as {snapshotGraphKey:(c:unknown)=>Promise<string>;snapshotGraph?:unknown};
    const original=internal.snapshotGraphKey.bind(store);let calls=0;
    // The stage's own key read is where a concurrent build's store can land: simulate it there.
    internal.snapshotGraphKey=async(c:unknown)=>{const key=await original(c);if(++calls===1)internal.snapshotGraph={key:'pre-commit',states:new Map(),aliases:new Map()};return key;};
    try{const revision=next(p);revision.records.find(r=>r.id===p.climbId)!.fields.description='Raced';await ledger.receive(revision);}
    finally{internal.snapshotGraphKey=original;}
    expect(calls).toBeGreaterThan(0);expect(store.heldSnapshotGraphs()).toBe(1);
    expect((await store.assemblySnapshotTagged(p.sourceId)).timings).toMatchObject({graphReused:true,graphFollowedWrite:true});
  });
  // The persistent case (b9 04:03–04:07Z): a delivery that changes nothing stages at the CURRENT key, so a shared graph at
  // that same key was reused by every build and both stayed held until a real write. A reuse keeps one.
  it('keeps one graph when a delivery that changed nothing staged at the current key',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'noop-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);await store.assemblySnapshotTagged(p.sourceId);
    const internal=store as unknown as {snapshotGraph?:{key:string};pendingSnapshotGraph?:{key:string}};
    // The state the race left: shared and staged graphs at one key.
    internal.pendingSnapshotGraph={...internal.snapshotGraph!};expect(store.heldSnapshotGraphs()).toBe(2);
    expect((await store.assemblySnapshotTagged(p.sourceId)).timings.graphReused).toBe(true);expect(store.heldSnapshotGraphs()).toBe(1);
  });
  // e7 2026-11-21 (correction provenance): only corrections a migration or a service set are cleared, previewed first.
  it('clears only the corrections a migration or service set, previewed and bound to its plan hash',async()=>{
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'prov-'+v:v)) as RockSuiteClimbDelivery;
    await ledger.receive(p);
    let sector=await store.record('prov-sector',['PUBLIC']);const original=sector.description;
    await store.edit({id:'service:rockexplorer:test-repair',decisionId:'test'},sector.id,{mutationId:randomUUID(),expectedRevision:sector.revision,patch:{description:'A service wrote this'},reset:[]});
    const mutation=randomUUID(),plan=[{id:sector.id,fields:['description' as const]}];
    const preview=await clearMigrationCorrections(pool,'preview',mutation,plan);
    expect(preview.entries[0]).toMatchObject({fields:['description'],setters:{description:{actor:'service:rockexplorer:test-repair'}},
      resolvedChanges:{description:{before:'A service wrote this',after:original}}});
    expect((await store.record(sector.id,['PUBLIC'])).description).toBe('A service wrote this');
    await expect(clearMigrationCorrections(pool,'apply',mutation,plan,'0'.repeat(64))).rejects.toThrow(/plan changed/u);
    // r2111 (e7): all or nothing. A second record that moves after the preview refuses the whole plan, names it, writes none.
    let area=await store.record('prov-area',['PUBLIC']);
    await store.edit({id:'service:rockexplorer:test-repair',decisionId:'test'},area.id,{mutationId:randomUUID(),expectedRevision:area.revision,patch:{description:'Also a service'},reset:[]});
    area=await store.record(area.id,['PUBLIC']);
    const both=[...plan,{id:area.id,fields:['description' as const]}],pair=randomUUID(),reviewed=await clearMigrationCorrections(pool,'preview',pair,both);
    await store.edit({id:'service:rockexplorer:test-repair',decisionId:'test'},area.id,{mutationId:randomUUID(),expectedRevision:area.revision,patch:{description:'Moved after review'},reset:[]});
    await expect(clearMigrationCorrections(pool,'apply',pair,both,reviewed.planHash)).rejects.toThrow(new RegExp(`plan changed.*${area.id}@${area.revision+1}`,'u'));
    expect((await store.record(sector.id,['PUBLIC'])).description).toBe('A service wrote this');
    expect((await store.record(area.id,['PUBLIC'])).description).toBe('Moved after review');
    // The lock-time check: a reviewed revision that no longer matches writes nothing and names the record.
    const now=(await store.record(sector.id,['PUBLIC'])).revision;
    const stale=new Map([[sector.id,{expectedRevision:now-1,state:(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[sector.id])).rows[0].state}]]);
    await expect(store.applyReviewedStates({id:'service:test',decisionId:'test'},randomUUID(),stale,{})).rejects.toThrow(new RegExp(`${sector.id}@${now} \\(reviewed ${now-1}\\)`,'u'));
    expect((await store.record(sector.id,['PUBLIC'])).revision).toBe(now);
    expect((await clearMigrationCorrections(pool,'apply',mutation,plan,preview.planHash)).results).toEqual([expect.objectContaining({id:sector.id,cleared:['description']})]);
    sector=await store.record(sector.id,['PUBLIC']);expect(sector.description).toBe(original);
    // A person's correction is never cleared here, whatever is asked.
    await store.edit(actor,sector.id,{mutationId:randomUUID(),expectedRevision:sector.revision,patch:{description:'A person wrote this'},reset:[]});
    await expect(clearMigrationCorrections(pool,'preview',randomUUID(),plan)).rejects.toThrow(/not a migration or service/u);
    await expect(clearMigrationCorrections(pool,'preview',randomUUID(),[{id:sector.id,fields:['name']}])).rejects.toThrow(/No name correction/u);
    // r2111 (2026-11-22, Purgatório): a record with no current source value is refused in preview, before any write.
    const orphan=await store.record('prov-area',['PUBLIC']);
    await store.edit({id:'service:rockexplorer:test-repair',decisionId:'test'},orphan.id,{mutationId:randomUUID(),expectedRevision:orphan.revision,patch:{description:'Service-set'},reset:[]});
    await pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{contributions}',(SELECT jsonb_agg(c||'{"withdrawn":true}') FROM jsonb_array_elements(state->'contributions') c)) WHERE id=$1`,[orphan.id]);
    await expect(clearMigrationCorrections(pool,'preview',randomUUID(),[{id:orphan.id,fields:['description']}])).rejects.toThrow(/editor would refuse/u);
    // ... but an ARCHIVED one (Purgatório) has its machine-set pins DROPPED, resolving exactly as stored, so the producer's
    // next delivery can revive it.
    // A person's correction on the same record is never dropped (e7): it is refused, and stays.
    await store.edit(actor,orphan.id,{mutationId:randomUUID(),expectedRevision:(await store.record(orphan.id,['PUBLIC'])).revision,patch:{name:'Named by a person'},reset:[]});
    await store.edit({id:'service:rockexplorer:test-repair',decisionId:'test'},orphan.id,{mutationId:randomUUID(),expectedRevision:(await store.record(orphan.id,['PUBLIC'],true)).revision,patch:{stage:'ARCHIVED'},reset:[]});
    await expect(clearMigrationCorrections(pool,'preview',randomUUID(),[{id:orphan.id,fields:['description','name']}])).rejects.toThrow(/not a migration or service/u);
    const archivedBefore=await store.record(orphan.id,['PUBLIC'],true),drop=randomUUID();
    const dropPlan=[{id:orphan.id,fields:['description' as const,'stage' as const]}],dropPreview=await clearMigrationCorrections(pool,'preview',drop,dropPlan);
    expect(dropPreview.entries[0]).toMatchObject({mode:'DROP',resolvedChanges:{}});
    await clearMigrationCorrections(pool,'apply',drop,dropPlan,dropPreview.planHash);
    const archivedAfter=await store.record(orphan.id,['PUBLIC'],true);
    expect({...archivedAfter,revision:0}).toEqual({...archivedBefore,revision:0});expect(archivedAfter.stage).toBe('ARCHIVED');
    expect(Object.keys((await pool.query('SELECT state FROM climbing.records WHERE id=$1',[orphan.id])).rows[0].state.corrections)).toEqual(['name']);
    expect(archivedAfter.name).toBe('Named by a person');
  });
  it('keeps issued approach evidence for 30 days unless a delivery used it, and accepts geometry only against it',async()=>{
    const evidence=new ApproachEvidenceLedger(pool),sha=(v:unknown)=>createHash('sha256').update(canonicalJson(v)).digest('hex');
    const from:[number,number]=[-9.4,38.7],to:[number,number]=[-9.3998,38.7003],proofSha256=sha(['no-route',randomUUID()]);
    const p=JSON.parse(JSON.stringify(completeDelivery(),(_k,v)=>typeof v==='string'&&['climb','rock','sector','area','region'].includes(v)?'walk-'+v:v)) as RockSuiteClimbDelivery;
    await evidence.record({schemaVersion:2,contract:'rocksuite.approach-evidence.v2',sourceId:p.sourceId,
      request:{requestId:randomUUID(),point:from,route:{from,to}},issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),
      coverage:'INSIDE',graphSha256:'9'.repeat(64),route:{status:'NO_ROUTE',valhallaErrorCode:442},authoredSections:[],network:null,proofSha256});
    expect((await evidence.find([proofSha256])).get(proofSha256)).toMatchObject({sourceId:p.sourceId,coverage:'INSIDE',route:{status:'NO_ROUTE'}});
    // An old unused proof goes; an old proof a delivery used stays.
    await pool.query(`INSERT INTO climbing.approach_evidence_receipts(proof_sha256,source_id,request,authored_sections,issued_at,expires_at,referenced_by)
      VALUES($1,$2,'{}','[]',now()-interval '31 days',now()-interval '31 days',NULL),($3,$2,'{}','[]',now()-interval '40 days',now()-interval '40 days',$4)`,
      ['1'.repeat(64),p.sourceId,'2'.repeat(64),randomUUID()]);
    await evidence.record({schemaVersion:2,contract:'rocksuite.approach-evidence.v2',sourceId:p.sourceId,request:{requestId:randomUUID(),point:from},
      issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),authoredSections:[],network:null,proofSha256:sha(randomUUID())});
    expect([...(await evidence.find(['1'.repeat(64),'2'.repeat(64)])).keys()]).toEqual(['2'.repeat(64)]);
    // A NO_ROUTE connector bound to that proof is accepted, and the proof becomes the delivery's evidence.
    const sector=p.records.find(r=>r.id==='walk-sector')!,segmentId=randomUUID(),approachId=randomUUID(),evidenceIds=[randomUUID()];
    const segment={...emptySourceFields('PATH_SEGMENT','Walk in'),parentId:'walk-area',sources:sector.fields.sources,line:{type:'LineString' as const,coordinates:[from,to]},
      pathSections:[{mode:'FREE' as const,coordinates:[from,to],path:{schemaVersion:1 as const,segmentId,revision:1,classification:'ESTIMATED_CONNECTOR' as const,
        sources:[{sourceId:p.sourceId,edition:p.sourceDocumentId,kind:'GUIDEBOOK' as const,permission:'UNKNOWN' as const,recordedAt:p.assembly.completedAt}],
        evidence:{method:'UNKNOWN' as const,notes:'',photoIds:[]},attributes:{},derivedFrom:[]}}],
      traceComparisons:[{mode:'ROUTE' as const,proofSha256,graphSha256:'9'.repeat(64),chunkId:randomUUID(),first:0,last:1,traceSha256:sha([from,to]),outcome:'NO_ROUTE' as const}]};
    const metres=approachLength([from,to]),assessmentId=randomUUID();p.assembly.assessmentIds.push(assessmentId);
    const approach={...emptySourceFields('APPROACH','Walk in'),parentId:'walk-area',sectorId:'walk-sector',sources:sector.fields.sources,segmentIds:[segmentId],
      sourceAccess:{minutes:null,metres:null,lineOrigin:null,guideEvidence:{sourceId:p.sourceId,edition:p.sourceDocumentId,recordedAt:p.assembly.completedAt,evidenceId:evidenceIds[0]!}},
      approachClassification:{schemaVersion:1 as const,owner:'ROCKINGEST' as const,recipe:'approach-classification-v1',assessmentId,
        distance:{metres,basis:'ESTIMATED_GEOMETRY' as const,stars:3,evidenceIds},exposure:{rating:'LOW' as const,reason:'Easy walk',evidenceIds},
        steepness:{rating:'GENTLE' as const,reason:'Flat walk',evidenceIds},
        preference:{policy:'exposure-steepness-distance-v1' as const,candidateIds:[approachId],rank:1,preferred:true,uncertain:false}},
      approachPreference:{preferred:true,tier:1,revision:1}};
    p.records.push({id:segmentId,revision:1,aliases:[],replaces:[],fields:segment,evidenceIds},{id:approachId,revision:1,aliases:[],replaces:[],fields:approach,evidenceIds});
    sector.fields.container!.access!.approachIds=[approachId];sector.fields.container!.access!.missing=['parking','parking_connection','sector_border'];
    const forged=structuredClone(p);forged.idempotencyKey=randomUUID();forged.records.find(r=>r.id===segmentId)!.fields.traceComparisons![0]!.proofSha256='3'.repeat(64);
    await expect(ledger.receive(forged)).rejects.toMatchObject({code:'approach_valhalla_verification_required',detail:{reason:'receipt_unknown'}});
    const receipt=await ledger.receive(p);
    expect((await pool.query('SELECT referenced_by FROM climbing.approach_evidence_receipts WHERE proof_sha256=$1',[proofSha256])).rows[0].referenced_by).toBe(receipt.id);
    // r2111 (e7 2026-11-22, Arribas Direitas): the walk becomes unverifiable (its receipt gone). The climb's next revision
    // carries it unchanged at its accepted revision and is accepted; a changed walk is still verified and refused.
    await pool.query('DELETE FROM climbing.approach_evidence_receipts WHERE proof_sha256=$1',[proofSha256]);
    const same=next(p);for(const r of same.records)if([segmentId,approachId].includes(r.id))r.revision=1;
    same.records.find(r=>r.id==='walk-sector')!.fields.description='The sector changed, the walk did not';
    await ledger.receive(same);
    const changed=next(same);for(const r of changed.records)if(r.id===approachId)r.revision=1;
    changed.records.find(r=>r.id===segmentId)!.fields.description='The walk changed';
    await expect(ledger.receive(changed)).rejects.toMatchObject({code:'approach_valhalla_verification_required',detail:{reason:'receipt_unknown'}});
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
    const delayed=new ClimbLedger(pool,store,{verify:async()=>{started();await held;return {verified:true};}},approaches);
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
