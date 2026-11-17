import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {LegacySourceFixture} from './legacy-source-fixture.js';
import {SourceFactLedger,type DeliveryAuthority} from '../src/source-ledger.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {reviewedFactHashInput} from '../../../src/climbing/spatial-observations.js';
import {sourcePayload,sourcePointValue} from './source-fixtures.js';
import {assertClimbingGraph} from '../../../src/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';
import {repairSourceAccess} from '../src/repair-source-access.js';
import {repairSourceIntegrity} from '../src/repair-source-integrity.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('source projection owner transaction',()=>{
  let admin:pg.Pool,pool:pg.Pool,database:string;
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='projection_test_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql','012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql','018_rocksuite_climbs.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    const policy={schemaVersion:1,revision:1,distances:{sectorMetres:50,areaMetres:500,regionMetres:5000},updatedAt:new Date().toISOString(),updatedBy:null};
    await pool.query('INSERT INTO climbing.grouping_policy_revisions(revision,policy,actor,mutation_id) VALUES(1,$1,$2,$3)',
      [JSON.stringify(policy),'synthetic-policy',randomUUID()]);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('commits the whole hierarchy once, retains independent approximate evidence, and rolls back failed projections',async()=>{
    await currentTestSchema(pool);const store=new ClimbingStore(pool),projector=new LegacySourceFixture(store),payload=sourcePayload();
    const snapshots=new WeakMap<object,string>(),read=store.sourceSnapshot.bind(store),persist=store.projectSources.bind(store);
    const fingerprint=(snapshot:Awaited<ReturnType<typeof read>>)=>canonicalHash({states:[...snapshot.states],aliases:[...snapshot.aliases]});
    vi.spyOn(store,'sourceSnapshot').mockImplementation(async client=>{
      const snapshot=await read(client);snapshots.set(snapshot,fingerprint(snapshot));return snapshot;
    });
    vi.spyOn(store,'projectSources').mockImplementation(async(client,actor,mutation,inputs,snapshot)=>{
      expect(snapshot?.client).toBe(client);expect(fingerprint(snapshot!)).toBe(snapshots.get(snapshot!));
      return persist(client,actor,mutation,inputs,snapshot);
    });
    payload.facts.push({...structuredClone(payload.facts[0]!),observationId:'source-position',revisionId:randomUUID(),field:'spatial_observation',value:sourcePointValue('boulder',[-8,39],120)});
    for(const fact of payload.facts){fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;}
    const authorizationId=randomUUID(),authority:DeliveryAuthority={kind:'HUMAN',authorizationId,
      actor:{id:payload.submittedByUserId,decisionId:authorizationId},
      recheck:async()=>({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]})};
    const failure=new SourceFactLedger(pool,async(client,input)=>{await projector.project(client,input);throw Error('Synthetic failure after projection');});
    await expect(failure.receive(payload,authority)).rejects.toThrow('Synthetic failure after projection');
    expect((await pool.query('SELECT count(*)::int n FROM climbing.records')).rows[0].n).toBe(0);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.source_revisions')).rows[0].n).toBe(0);
    const ledger=new SourceFactLedger(pool,(client,input)=>projector.project(client,input));
    const receipt=await ledger.receive(payload,authority);expect(await ledger.receive(payload,authority)).toEqual(receipt);
    // The first boulder and its complete ancestry publish together; missing climbs stay advisory.
    expect((await store.page(['PUBLIC'])).records).toHaveLength(4);
    const page=await store.page(['PRIVATE','MEMBERS']);expect(page.records).toHaveLength(4);
    const boulder=page.records.find(r=>r.kind==='BOULDER')!;
    expect((await pool.query('SELECT code FROM climbing.import_findings ORDER BY code')).rows.map(r=>r.code)).toEqual(
      ['boulder_sketch_position','boulder_without_problems','sector_without_approach','sector_without_parking']);
    const listed=await store.importFindings({sourceId:payload.sourceId,code:'boulder_without_problems'},['PRIVATE','MEMBERS']);
    expect(listed).toMatchObject({count:1,findings:[{recordId:boulder.id,kind:'BOULDER',visibility:'PUBLIC',holding:false}]});
    expect((await store.importFindings({},['PUBLIC'])).count).toBeGreaterThan(0);
    const alias='climbing_ingest:'+payload.sourceId+':boulder';expect((await store.record(alias,['PRIVATE','MEMBERS'])).id).toBe(boulder.id);
    const evidence=await store.evidence(alias,['PRIVATE','MEMBERS']);
    expect(evidence.id).toBe(boulder.id);expect(evidence.facts.map(f=>f.fact.revisionId).sort()).toEqual(payload.facts.map(f=>f.revisionId).sort());
    expect(evidence.facts.every(f=>f.sourceSystem==='CLIMBING_INGEST'&&f.sourceId===payload.sourceId)).toBe(true);
    expect((await store.evidence(alias,[])).facts).toEqual([]);
    const field={...boulder.establishment[0]!,id:'field:'+randomUUID(),origin:'DEVELOPMENT' as const,citationId:'retained-field-visit'};
    await store.edit(authority.actor,boulder.id,{mutationId:randomUUID(),expectedRevision:boulder.revision,reset:[],patch:{
      // The field visit establishes an approximate ground position; retaining
      // the guide's SKETCH precision would deliberately exclude area learning.
      name:'Field name',stage:'DEVELOPMENT_ADVANCED',spatial:{...boulder.spatial,precision:'APPROXIMATE'},establishment:[field]}});
    const withdrawal=structuredClone(payload);withdrawal.idempotencyKey=randomUUID();
    for(const fact of withdrawal.facts){fact.previousRevisionId=fact.revisionId;fact.revisionId=randomUUID();fact.revision++;
      fact.operation='retract';fact.value=null;fact.retractionReason='Source withdrawn';
      fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;}
    await ledger.receive(withdrawal,authority);
    expect((await store.record(alias,['PUBLIC'])).id).toBe(boulder.id);
    // The boulder a person worked on stands; its retained public context is only still reported for the access it lacks.
    expect((await pool.query('SELECT code FROM climbing.import_findings ORDER BY code')).rows.map(r=>r.code)).toEqual(['sector_without_approach','sector_without_parking']);
    const retained=await store.record(alias,['PUBLIC','MEMBERS','PRIVATE']);
    expect(retained).toMatchObject({id:boulder.id,name:'Field name',stage:'DEVELOPMENT_ADVANCED',establishment:[field]});
    expect((await store.evidence(alias,['PUBLIC','MEMBERS','PRIVATE'])).facts).toEqual([]);
    const changes=await store.changes(['PUBLIC','MEMBERS','PRIVATE'],'0');
    expect(changes.changes.find(c=>c.id===boulder.id)!.learning).toMatchObject({object:{eligible:false},area:{eligible:true,region:{radiusMetres:120}}});
    expect((await store.page(['PUBLIC','MEMBERS','PRIVATE'])).records).toHaveLength(4);
  });
  it('retains an unlocated source lead with complete ancestry, then withdraws its empty generated context',async()=>{
    await currentTestSchema(pool);const store=new ClimbingStore(pool),projector=new LegacySourceFixture(store),payload=sourcePayload();
    const fact=payload.facts[0]!;fact.field='map_position';fact.value={label:'15'};
    fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;
    const authorizationId=randomUUID(),authority:DeliveryAuthority={kind:'HUMAN',authorizationId,
      actor:{id:payload.submittedByUserId,decisionId:authorizationId},
      recheck:async()=>({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]})};
    const ledger=new SourceFactLedger(pool,(client,input)=>projector.project(client,input));
    const receipt=await ledger.receive(payload,authority);expect(await ledger.receive(payload,authority)).toEqual(receipt);
    const alias='climbing_ingest:'+payload.sourceId+':boulder',boulder=await store.record(alias,['PRIVATE']);
    const ancestry=[boulder];let parent=boulder.parentId;
    while(parent){const next=await store.record(parent,['PRIVATE']);ancestry.push(next);parent=next.parentId;}
    expect(ancestry.map(r=>r.kind)).toEqual(['BOULDER','SECTOR','AREA','REGION']);assertClimbingGraph(ancestry);
    expect(ancestry.every(r=>r.visibility==='PUBLIC'&&r.stage==='DEVELOPMENT_STARTED'&&r.establishment.length===0&&r.spatial.point===null)).toBe(true);
    payload.idempotencyKey=randomUUID();fact.previousRevisionId=fact.revisionId;fact.revisionId=randomUUID();fact.revision++;
    fact.operation='retract';fact.value=null;fact.retractionReason='Withdrawn';
    fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;
    await ledger.receive(payload,authority);
    for(const r of ancestry){await expect(store.record(r.id,['PRIVATE'])).rejects.toThrow(/unavailable/u);
      expect((await store.record(r.id,['PRIVATE'],true)).stage).toBe('ARCHIVED');}
  });
  it('previews and repairs retained parking subjects once through the owner change feed',async()=>{
    await currentTestSchema(pool);const store=new ClimbingStore(pool),projector=new LegacySourceFixture(store),payload=sourcePayload();
    const fact=payload.facts[0]!;fact.subjectKind='place';fact.sourceSubjectId='parking';fact.value='Source parking';
    const point=sourcePointValue('parking',[-8,39]),position={...point,role:'parking' as const,subject:{...point.subject,kind:'place' as const}};
    payload.facts.push({...structuredClone(fact),field:'spatial_observation',observationId:'parking-position',revisionId:randomUUID(),value:position});
    for(const f of payload.facts){f.factSha256=canonicalHash(reviewedFactHashInput(f));f.approval.factSha256=f.factSha256;}
    const authorizationId=randomUUID(),actor={id:payload.submittedByUserId,decisionId:authorizationId};
    // Retained legacy identity predates child-first publication. Its human name
    // remains independent when the source later establishes parking semantics.
    const parkingId=randomUUID(),legacyAlias='climbing_ingest:'+payload.sourceId+':parking';
    await store.contribution(actor,randomUUID(),parkingId,{key:legacyAlias,revision:1,withdrawn:false,
      fields:emptySourceFields('PLACE','Source parking'),claimIds:[]},[legacyAlias]);
    await store.edit(actor,parkingId,{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Retained human name'},reset:[]});
    const ledger=new SourceFactLedger(pool,(client,input)=>projector.project(client,input));
    await ledger.receive(payload,{kind:'HUMAN',authorizationId,actor,
      recheck:async()=>({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]})});
    const alias='climbing_ingest:'+payload.sourceId+':parking',parking=await store.record(alias,['PUBLIC','MEMBERS','PRIVATE']);
    await store.edit(actor,parking.id,{mutationId:randomUUID(),expectedRevision:parking.revision,reset:[],patch:{name:'Retained human name'}});
    const old=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[parking.id])).rows[0].state;
    old.record.kind='PLACE';for(const c of old.contributions)c.fields.kind='PLACE';
    await pool.query('UPDATE climbing.records SET state=$2 WHERE id=$1',[parking.id,JSON.stringify(old)]);
    let previewReadOnly=false;
    const guardedPool={connect:async()=>{const db=await pool.connect();return {release:()=>db.release(),query:async(text:string,values?:unknown[])=>{
      const result=await db.query(text,values);
      if(text.startsWith('BEGIN'))previewReadOnly=(await db.query('SHOW transaction_read_only')).rows[0].transaction_read_only==='on';
      return result;
    }};}} as unknown as pg.Pool;
    const beforePreview=(await pool.query('SELECT (SELECT max(sequence)::text FROM climbing.changes) through,(SELECT count(*)::int FROM climbing.mutations) mutations,(SELECT md5(string_agg(id||revision::text||state::text, chr(10) ORDER BY id)) FROM climbing.records) records')).rows[0];
    const mutation=randomUUID(),preview=await repairSourceAccess(guardedPool,mutation);
    expect(previewReadOnly).toBe(true);
    expect((await pool.query('SELECT (SELECT max(sequence)::text FROM climbing.changes) through,(SELECT count(*)::int FROM climbing.mutations) mutations,(SELECT md5(string_agg(id||revision::text||state::text, chr(10) ORDER BY id)) FROM climbing.records) records')).rows[0]).toEqual(beforePreview);
    expect(preview.applied).toBe(false);expect(preview.changes).toContainEqual(expect.objectContaining({id:parking.id,from:'PLACE',to:'PARKING'}));
    expect((await store.record(alias,['PUBLIC','MEMBERS','PRIVATE'])).kind).toBe('PLACE');
    await expect(repairSourceAccess(pool,mutation,'0'.repeat(64))).rejects.toThrow('snapshot changed');
    const result=await repairSourceAccess(pool,mutation,preview.planSha256);
    expect(result.applied).toBe(true);expect((await repairSourceAccess(pool,mutation,preview.planSha256)).replayed).toBe(true);
    expect(await store.record(alias,['PUBLIC','MEMBERS','PRIVATE'])).toMatchObject({id:parking.id,kind:'PARKING',name:'Retained human name'});
    expect((await repairSourceAccess(pool,randomUUID())).changes).toEqual([]);
    expect(Number((await pool.query('SELECT count(*) n FROM climbing.changes WHERE mutation_id=$1',[mutation])).rows[0].n)).toBeGreaterThan(0);
  });

  it('applies a reviewed integrity replay although unrelated deliveries landed after the preview',async()=>{
    await currentTestSchema(pool);const store=new ClimbingStore(pool),projector=new LegacySourceFixture(store);
    const ledger=new SourceFactLedger(pool,(client,input)=>projector.project(client,input));
    const deliver=async(payload:ReturnType<typeof sourcePayload>)=>{
      for(const f of payload.facts){f.factSha256=canonicalHash(reviewedFactHashInput(f));f.approval.factSha256=f.factSha256;}
      const authorizationId=randomUUID();
      await ledger.receive(payload,{kind:'HUMAN',authorizationId,actor:{id:payload.submittedByUserId,decisionId:authorizationId},
        recheck:async()=>({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:payload.sourceDocumentId,sha256:payload.sourceSha256}]})});};
    const first=sourcePayload();await deliver(first);
    const alias='climbing_ingest:'+first.sourceId+':boulder',boulder=await store.record(alias,['PUBLIC','MEMBERS','PRIVATE']);
    // The stored contribution drifts from what the source states; the replay restores it.
    const old=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[boulder.id])).rows[0].state;
    for(const c of old.contributions)if(c.key===alias)c.fields.name='Drifted';
    await pool.query('UPDATE climbing.records SET state=$2 WHERE id=$1',[boulder.id,JSON.stringify(old)]);
    const mutation=randomUUID(),preview=await repairSourceIntegrity(pool,mutation);
    expect(preview.applied).toBe(false);expect(preview.changes.some((c:{id:string})=>c.id===boulder.id)).toBe(true);
    // A wrong review is refused while there is something to apply.
    await expect(repairSourceIntegrity(pool,randomUUID(),'0'.repeat(64))).rejects.toThrow('differ from the reviewed preview');
    // Another source is delivered between preview and apply. Every delivery re-plans all sources, so it already
    // restored the drift: apply finds nothing left and succeeds without asking for a new preview.
    const other=sourcePayload();for(const f of other.facts)if(f.field==='name')f.value='Unrelated boulder far away';
    await deliver(other);
    const result=await repairSourceIntegrity(pool,mutation,preview.planSha256);expect(result.changes).toEqual([]);
    expect(result.applied).toBe(true);expect((await repairSourceIntegrity(pool,mutation,preview.planSha256)).replayed).toBe(true);
    expect((await pool.query('SELECT state FROM climbing.records WHERE id=$1',[boulder.id])).rows[0].state.contributions
      .find((c:{key:string})=>c.key===alias).fields.name).not.toBe('Drifted');
  });
});
