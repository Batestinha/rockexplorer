import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {FacilityLedger,FacilityLedgerConflict} from '../src/facility-ledger.js';
import {importFacilities} from '../src/facility-import.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {currentTestSchema} from './test-migrations.js';
import {RecordStateSchema,type RecordState} from '../../../src/climbing/record-state.js';
import type {RockSuiteFacilityContribution} from '../../../src/climbing/facility-contribution.js';
// The owner throws the built package's classes.
import {FacilityRulesRefusal} from '../../../dist/climbing/facility-contribution.js';
import type {FacilityDetails} from '../../../src/climbing/facility.js';
import {facilityContribution,facilityFields,facilityWithdrawal,nextFacilityRevision} from '../../../test/fixtures/facility-contribution.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
type Manifest={entries:{record:{id:string;name:string;facility:FacilityDetails}}[]};
(connectionString?describe:describe.skip)('Rockingest-fed climbing facilities at the owner',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,ledger:FacilityLedger,database:string,manifest:Manifest;
  const seal=vi.fn(async(payload:RockSuiteFacilityContribution,payloadSha256:string)=>({schemaVersion:1 as const,contract:'rocksuite.facility-seal.v1' as const,
    idempotencyKey:payload.idempotencyKey,payloadSha256,assemblyId:payload.assembly.id,dependencySha256:payload.assembly.dependencySha256,
    generatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),evidenceSha256:'f'.repeat(64)}));
  const actor={id:'synthetic-editor',decisionId:'synthetic-decision'};
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(url.hostname!=='127.0.0.1'||url.pathname!=='/climbing_test')throw Error('An isolated database is required');
    admin=new pg.Pool({connectionString});database='facility_delivery_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    const directory=new URL('../../../db/climbing/',import.meta.url);
    for(const name of (await readdir(directory)).filter(n=>/^\d+_.*\.sql$/u.test(n)).sort())await pool.query(await readFile(new URL(name,directory),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);ledger=new FacilityLedger(pool,store,{verify:seal});
    manifest=JSON.parse(await readFile(new URL('../../../data/facilities/portugal-2026-11-12.json',import.meta.url),'utf8')) as Manifest;
    expect((await importFacilities(pool,'apply',manifest)).results.every(r=>r.outcome==='CREATED')).toBe(true);
  },120000);
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const venue=(prefix:string)=>manifest.entries.find(e=>e.record.name.startsWith(prefix))!.record;
  const state=async(id:string):Promise<RecordState>=>RecordStateSchema.parse((await pool.query('SELECT state FROM climbing.records WHERE id=$1',[id])).rows[0].state);
  const heads=async(facilityId:string)=>(await pool.query('SELECT * FROM climbing.facility_heads WHERE facility_id=$1',[facilityId])).rows;
  const refusal=async(payload:RockSuiteFacilityContribution)=>{
    const error=await ledger.receive(payload).then(()=>undefined,(e:unknown)=>e);
    expect(await heads(payload.facilityId)).toEqual([]);
    expect((await pool.query('SELECT 1 FROM climbing.facility_deliveries WHERE idempotency_key=$1',[payload.idempotencyKey])).rowCount).toBe(0);
    if(error instanceof FacilityLedgerConflict)return {code:error.code,status:error.status,detail:error.detail};
    if(error instanceof FacilityRulesRefusal)return {code:'facility_rules_refused',reason:error.reason};
    throw error??Error('accepted');
  };

  it('creates a venue from explicit identities, replays its receipt and refuses a changed payload under the same key',async()=>{
    const payload=facilityContribution(),receipt=await ledger.receive(payload);
    expect(receipt).toMatchObject({contract:'rocksuite.facility-receipt.v1',facilityId:payload.facilityId,recordId:payload.record.id,
      revision:1,outcome:'CREATED',recordRevision:1,published:true,payloadSha256:canonicalHash(payload)});
    expect(seal).toHaveBeenCalledWith(payload,canonicalHash(payload));
    const created=await state(payload.record.id);
    expect(created.contributions.map(c=>c.key)).toEqual(['rocksuite-facility:'+payload.facilityId]);
    expect(created.record.facility).toEqual(payload.record.fields.facility);
    const aliases=(await pool.query('SELECT alias FROM climbing.aliases WHERE record_id=$1 ORDER BY alias',[payload.record.id])).rows.map(r=>r.alias);
    expect(aliases).toEqual([...payload.record.aliases,payload.record.id].sort());
    expect(await heads(payload.facilityId)).toMatchObject([{record_id:payload.record.id,revision:'1',revision_id:payload.revisionId,operation:'UPSERT'}]);
    expect(await ledger.receive(structuredClone(payload))).toEqual(receipt);
    expect(await ledger.receipt(payload.idempotencyKey,receipt.payloadSha256)).toEqual(receipt);
    const changed={...structuredClone(payload),record:{...structuredClone(payload.record),fields:facilityFields({openingHours:'Weekends'})}};
    await expect(ledger.receive(changed)).rejects.toMatchObject({code:'facility_idempotency_conflict'});
    await expect(ledger.receipt(payload.idempotencyKey,'0'.repeat(64))).rejects.toMatchObject({code:'facility_idempotency_conflict'});
  });

  it('attaches to a seeded venue by alias, supersedes the seed for what it states and accepts its verification',async()=>{
    const seeded=venue('Climb UP'),before=await state(seeded.id);
    const fields=facilityFields({status:'TEMPORARILY_CLOSED',bouldering:null,boards:[],verifiedAt:'2026-11-19T10:00:00Z',
      externalIds:[{source:'ROCK_CLIMBING_PORTUGAL',id:'climb-up'},{source:'OPERATOR',id:'climbup.example.pt'}]},'Climb UP');
    const receipt=await ledger.receive(facilityContribution({recordId:seeded.id,fields}));
    expect(receipt).toMatchObject({recordId:seeded.id,outcome:'UPDATED',published:false});
    const after=await state(seeded.id),f=after.record.facility!;
    expect(f).toMatchObject({status:'TEMPORARILY_CLOSED',access:'PUBLIC',verifiedAt:'2026-11-19T10:00:00Z',bouldering:before.record.facility!.bouldering,
      boards:before.record.facility!.boards,openingHours:fields.facility!.openingHours});
    expect(f.references.map(r=>r.url)).toEqual([...new Set([...fields.facility!.references,...before.record.facility!.references].map(r=>r.url))]);
    expect(f.externalIds.map(r=>r.source+':'+r.id).sort()).toEqual(['OPERATOR:climbup.example.pt','OSM:node/10793268621','ROCK_CLIMBING_PORTUGAL:climb-up']);
    expect(after.contributions.map(c=>c.key).sort()).toEqual(['reviewed-facilities:'+seeded.id,expect.stringMatching(/^rocksuite-facility:/u)]);
    expect((await pool.query("SELECT record_id FROM climbing.aliases WHERE alias='facility:OPERATOR:climbup.example.pt'")).rows).toEqual([{record_id:seeded.id}]);
  });

  it('resolves identity by explicit identities only and writes nothing when they disagree',async()=>{
    const dolinas=venue('Dolinas'),upa=venue('upa!'),proa=venue('Proa'),vertigo=venue('Vertigo Climbing'),crux=venue('Crux');
    const rcp=(...ids:string[])=>ids.map(id=>({source:'ROCK_CLIMBING_PORTUGAL' as const,id}));
    const span=await refusal(facilityContribution({recordId:dolinas.id,fields:facilityFields({externalIds:rcp('dolinas-climbing-center','upa-climbing-center')})}));
    expect(span).toMatchObject({code:'facility_identity_conflict',status:409,detail:{reason:'aliases_span_venues',recordIds:[dolinas.id,upa.id].sort()}});
    const mismatch=await refusal(facilityContribution({fields:facilityFields({externalIds:rcp('proa-climbing-center')})}));
    expect(mismatch).toMatchObject({code:'facility_identity_mismatch',detail:{recordId:proa.id,reason:'aliases'}});
    const unproven=await refusal(facilityContribution({recordId:vertigo.id,fields:facilityFields({externalIds:[{source:'OSM',id:'node/999001'}]})}));
    expect(unproven).toMatchObject({code:'facility_identity_conflict',detail:{reason:'no_shared_identity'}});
    const mine=facilityContribution({recordId:crux.id,fields:facilityFields({externalIds:rcp('crux-climbing-center')},'Crux')});
    await ledger.receive(mine);
    const theirs=await refusal(facilityContribution({recordId:crux.id,fields:facilityFields({externalIds:rcp('crux-climbing-center')},'Crux')}));
    expect(theirs).toMatchObject({code:'facility_identity_conflict',detail:{reason:'venue_held_by_other_facility',facilityIds:[mine.facilityId]}});
    const other=await refusal(facilityContribution({recordId:'venue-'+randomUUID(),fields:{...facilityFields({externalIds:[{source:'OSM',id:'way/31337'}]}),parentId:'missing-region'}}));
    expect(other).toMatchObject({code:'facility_parent_unavailable',detail:{parentId:'missing-region'}});
  });

  it('follows the revision lineage of each facility',async()=>{
    const first=facilityContribution({fields:facilityFields({externalIds:[{source:'OSM',id:'relation/4242'}]})});
    const accepted=await ledger.receive(first),second=nextFacilityRevision(first,facilityFields({externalIds:[{source:'OSM',id:'relation/4242'}],openingHours:'Daily 09:00–23:00'}));
    const skipped=nextFacilityRevision(second);
    await expect(ledger.receive(skipped)).rejects.toMatchObject({code:'facility_revision_conflict',detail:{currentRevision:1,currentRevisionId:first.revisionId}});
    await expect(ledger.receive({...second,previousRevisionId:randomUUID()})).rejects.toMatchObject({code:'facility_revision_conflict'});
    expect(await ledger.receive(second)).toMatchObject({revision:2,outcome:'UPDATED'});
    expect((await state(first.record.id)).record.facility?.openingHours).toBe('Daily 09:00–23:00');
    expect(await ledger.receive(first)).toEqual(accepted);
  });

  it('keeps people’s corrections for the properties they changed',async()=>{
    const ids=[{source:'OSM' as const,id:'way/777001'}],first=facilityContribution({fields:facilityFields({externalIds:ids})});
    await ledger.receive(first);
    const current=await store.record(first.record.id,['PUBLIC']);
    await store.edit(actor,current.id,{mutationId:randomUUID(),expectedRevision:current.revision,
      patch:{facility:{...current.facility!,openingHours:'Saturdays only'}},reset:[]});
    await ledger.receive(nextFacilityRevision(first,facilityFields({externalIds:ids,status:'CLOSED',openingHours:'Mon–Sun 08:00–20:00'})));
    const after=await state(first.record.id);
    expect(after.facilityCorrections).toEqual(['openingHours']);
    expect(after.record.facility).toMatchObject({status:'CLOSED',openingHours:'Saturdays only'});
    const listed=(await ledger.snapshot()).facilities.find(f=>f.id===first.record.id)!;
    expect(listed.corrected).toEqual({fields:['facility'],facility:['openingHours']});
  });

  it('withdraws only an accepted facility: a created venue is archived and a seeded one returns to the seed',async()=>{
    const ids=[{source:'OSM' as const,id:'node/880011'}],first=facilityContribution({fields:facilityFields({externalIds:ids})});
    await ledger.receive(first);
    const withdrawal=facilityWithdrawal(first);
    expect(await ledger.receive(withdrawal)).toMatchObject({operation:'WITHDRAW',outcome:'WITHDRAWN',published:false});
    expect((await state(first.record.id)).record.stage).toBe('ARCHIVED');
    expect(await heads(first.facilityId)).toMatchObject([{operation:'WITHDRAW',revision:'2'}]);
    await expect(ledger.receive(facilityWithdrawal(withdrawal))).rejects.toMatchObject({code:'facility_withdrawal_without_head'});
    expect(await ledger.receive(nextFacilityRevision(withdrawal))).toMatchObject({operation:'UPSERT',outcome:'UPDATED',published:true});
    expect((await state(first.record.id)).record.stage).toBe('DEVELOPMENT_STARTED');

    const dolinas=venue('Dolinas'),seedFacility=(await state(dolinas.id)).record.facility;
    const attached=facilityContribution({recordId:dolinas.id,fields:facilityFields({status:'CLOSED',
      externalIds:[{source:'ROCK_CLIMBING_PORTUGAL',id:'dolinas-climbing-center'},{source:'OPERATOR',id:'dolinas.example.pt'}]},'Dolinas')});
    await ledger.receive(attached);expect((await state(dolinas.id)).record.facility?.status).toBe('CLOSED');
    expect(await ledger.receive(facilityWithdrawal(attached,'IDENTITY_ERROR'))).toMatchObject({outcome:'WITHDRAWN',published:true});
    const restored=await state(dolinas.id);
    expect(restored.record.facility).toEqual(seedFacility);expect(restored.record.name).toBe(dolinas.name);
    // Aliases are permanent: the identity the withdrawn reading added stays on the venue.
    expect((await pool.query("SELECT record_id FROM climbing.aliases WHERE alias='facility:OPERATOR:dolinas.example.pt'")).rows).toEqual([{record_id:dolinas.id}]);
  });

  it('refuses rule violations and unnormalized payloads before any network proof or write',async()=>{
    seal.mockClear();
    const copied=facilityContribution();copied.record.fields={...copied.record.fields,description:'Copied text'};
    expect(await refusal(copied)).toEqual({code:'facility_rules_refused',reason:'facility_copied_content_not_allowed'});
    const untrimmed=facilityContribution();untrimmed.record.fields={...untrimmed.record.fields,name:'Climb Hub '};
    expect(await refusal(untrimmed)).toMatchObject({code:'facility_payload_not_normalized',status:400});
    expect(seal).not.toHaveBeenCalled();
  });

  it('follows a venue people merged: the old identity is redirected and the merged venue needs one facility',async()=>{
    const a=facilityContribution({fields:facilityFields({externalIds:[{source:'OSM',id:'node/660001'}]},'Merge A')});
    const b=facilityContribution({fields:facilityFields({externalIds:[{source:'OSM',id:'node/660002'}]},'Merge B')});
    await ledger.receive(a);await ledger.receive(b);
    const [target,source]=[await state(a.record.id),await state(b.record.id)];
    await store.merge(actor,{mutationId:randomUUID(),sourceId:b.record.id,targetId:a.record.id,
      expectedSourceRevision:source.record.revision,expectedTargetRevision:target.record.revision,choices:{}});
    const listed=await ledger.snapshot();
    expect(listed.heads.find(h=>h.facilityId===b.facilityId)?.recordId).toBe(a.record.id);
    expect(listed.facilities.find(f=>f.id===a.record.id)?.aliases).toEqual(expect.arrayContaining([b.record.id,'facility:OSM:node%2F660002']));
    await expect(ledger.receive(nextFacilityRevision(b))).rejects.toMatchObject({code:'facility_identity_mismatch',
      detail:{recordId:a.record.id,reason:'merged'}});
    await expect(ledger.receive(nextFacilityRevision(a))).rejects.toMatchObject({code:'facility_identity_conflict',
      detail:{reason:'venue_held_by_other_facility',facilityIds:[b.facilityId]}});
  });

  it('lists every venue, its explicit identities, contributions and heads for the producer',async()=>{
    const snapshot=await ledger.snapshot(),dolinas=venue('Dolinas');
    expect(snapshot).toMatchObject({contract:'rocksuite.facility-snapshot.v1',rulesVersion:1});
    expect(snapshot.facilities.length).toBeGreaterThanOrEqual(manifest.entries.length);
    const listed=snapshot.facilities.find(f=>f.id===dolinas.id)!;
    expect(listed.aliases).toEqual(expect.arrayContaining([dolinas.id,'facility:ROCK_CLIMBING_PORTUGAL:dolinas-climbing-center']));
    expect(listed.contributions).toEqual(expect.arrayContaining([{key:'reviewed-facilities:'+dolinas.id,revision:1,withdrawn:false},
      expect.objectContaining({withdrawn:true})]));
    expect(snapshot.heads.length).toBeGreaterThan(0);
    for(const head of snapshot.heads)expect(snapshot.facilities.some(f=>f.id===head.recordId)).toBe(true);
  });

  it('accepts deliveries as the runtime role with the shipped grants',async()=>{
    await pool.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='climbing_runtime') THEN CREATE ROLE climbing_runtime NOLOGIN; END IF; END $$");
    const grants=(await readFile(new URL('../../../ops/climbing/runtime-grants.sql',import.meta.url),'utf8')).replaceAll('ON DATABASE climbing',`ON DATABASE ${database}`);
    await pool.query(grants);
    const url=new URL(connectionString!);url.pathname='/'+database;
    const runtime=new pg.Pool({connectionString:url.href,options:'-c role=climbing_runtime -c jit=off'});
    try{
      const runtimeLedger=new FacilityLedger(runtime,new ClimbingStore(runtime),{verify:seal});
      const ids=[{source:'OSM' as const,id:'node/550055'}],first=facilityContribution({fields:facilityFields({externalIds:ids})});
      expect(await runtimeLedger.receive(first)).toMatchObject({outcome:'CREATED'});
      expect(await runtimeLedger.receive(facilityWithdrawal(first))).toMatchObject({outcome:'WITHDRAWN'});
      expect((await runtimeLedger.snapshot()).heads.some(h=>h.facilityId===first.facilityId)).toBe(true);
    }finally{await runtime.end();}
  });
});
