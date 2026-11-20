import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {upgradeContractV2} from '../src/upgrade-contract-v2.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {CreationEvidenceSchema} from '../src/legacy-starting-grades.js';
import {currentTestSchema} from './test-migrations.js';
import {emptySourceFields} from '../src/source-record.js';
import type {CommunityVoteEventV1} from '../../../src/climbing/ratings.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('contract v2 durable authority',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:randomUUID(),decisionId:'test-platform-authorization'};
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated test database required');
    admin=new pg.Pool({connectionString});database='contract_v2_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
    await currentTestSchema(pool,false);store=new ClimbingStore(pool);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const create=async(parentId:string|null=null)=>{
    const id=randomUUID();return (await store.create(actor,randomUUID(),{...emptySourceFields('PROBLEM','Test climb'),id,revision:0,parentId,
      grade:{system:'Font',value:'6A'}})).record;
  };
  const vote=(climbId:string,voterId=randomUUID(),revision=1,grade:string|null='6C',quality:number|null=2):CommunityVoteEventV1=>({
    contract:'rocksuite.community-vote.v1',eventId:randomUUID(),climbId,voterId,revision,grade,quality,scale:'FONT',
    operation:'UPSERT',eligibleCompletedAscent:true,consented:true});
  it('fences editor writes until coordinated activation and fills every missing ancestor',async()=>{
    await expect(store.create({...actor,scope:['PUBLIC']},randomUUID(),{...emptySourceFields('PROBLEM','New'),id:randomUUID(),revision:0})).rejects.toThrow(/activation|active|cutover/i);
    await pool.query('UPDATE climbing.contract_activation SET active=true WHERE version=2');
    const c=await create();expect(c.climb).toMatchObject({ownership:'SECTOR',rockId:null,sectorId:expect.any(String),areaId:expect.any(String),regionId:expect.any(String)});
    expect(c.spatial.point).toBeNull();
    const updated=await store.edit({...actor,scope:['PUBLIC']},c.id,{mutationId:randomUUID(),expectedRevision:c.revision,patch:{description:'Fact'},reset:[]});
    expect(updated.record.climb).toEqual(c.climb);
  });
  it('recomputes immediately, preserves the permanent lock and publishes no voter identities',async()=>{
    const c=await create(),events=Array.from({length:5},()=>vote(c.id));
    for(const event of events)await store.communityVote(event);
    let current=await store.record(c.id,['PUBLIC']);
    expect(current.ratings?.grade).toMatchObject({status:'CONSENSUS',value:{value:'6C'},voters:5,editableInRockDev:false});
    for(const event of events)expect(JSON.stringify(current)).not.toContain(event.voterId);
    const offlineEdit={mutationId:randomUUID(),expectedRevision:current.revision,patch:{grade:{system:'Font',value:'5'}},reset:[]};
    await expect(store.edit(actor,c.id,offlineEdit)).rejects.toThrow(/before consensus/);
    await expect(store.communityVote({...vote(c.id),consented:false})).rejects.toThrow();
    for(const event of events.slice(1))await store.communityVote({...event,eventId:randomUUID(),revision:2,operation:'WITHDRAW',grade:null,quality:null});
    current=await store.record(c.id,['PUBLIC']);expect(current.ratings?.grade).toMatchObject({status:'PROVISIONAL',voters:1,editableInRockDev:false});
    await store.communityVote({...events[0]!,eventId:randomUUID(),revision:2,operation:'WITHDRAW',grade:null,quality:null});
    current=await store.record(c.id,['PUBLIC']);expect(current.ratings?.grade).toMatchObject({status:'NONE',value:null,everEstablished:true});
    await store.communityVote(events[0]!);expect((await store.record(c.id,['PUBLIC'])).grade).toBeNull();
    await expect(store.edit(actor,c.id,{...offlineEdit,expectedRevision:current.revision})).rejects.toThrow(/before consensus/);
    await expect(pool.query('DELETE FROM climbing.community_vote_events WHERE climb_id=$1',[c.id])).rejects.toThrow(/immutable/i);
  });
  it('stores a problem on either physical rock form and a route only on a cliff',async()=>{
    // User rule 2026-11-20: "only bouldering problems get a physical boulder. trad and sport always are on cliffs" (2.6.4,
    // every write path). The converse, a problem at a cliff's base, stays allowed.
    for(const kind of ['BOULDER','CLIFF'] as const){
      const rock=(await store.create(actor,randomUUID(),{...emptySourceFields(kind,'Rock'),id:randomUUID(),revision:0})).record;
      for(const climbKind of ['PROBLEM','ROUTE'] as const){
        const create=()=>store.create(actor,randomUUID(),{...emptySourceFields(climbKind,'Climb'),id:randomUUID(),revision:0,parentId:rock.id});
        if(kind==='BOULDER'&&climbKind==='ROUTE'){await expect(create()).rejects.toThrow('Routes and pitches belong on a cliff, not a boulder');continue;}
        const climb=(await create()).record;
        expect(climb.climb).toMatchObject({ownership:'ROCK',rockId:rock.id,sectorId:rock.parentId});
      }
    }
  });
  it('deduplicates people across merged identities and reverses an unchanged merge with history intact',async()=>{
    const first=await create(),second=await create(first.parentId),people=Array.from({length:5},()=>randomUUID());
    for(const person of people){await store.communityVote(vote(first.id,person,1,'6B'));await store.communityVote(vote(second.id,person,2,'6C'));}
    const a=await store.record(first.id,['PUBLIC']),b=await store.record(second.id,['PUBLIC']),mergeId=randomUUID();
    await store.merge(actor,{mutationId:mergeId,sourceId:b.id,targetId:a.id,expectedSourceRevision:b.revision,expectedTargetRevision:a.revision,choices:{}});
    expect((await store.record(b.id,['PUBLIC'])).ratings?.grade).toMatchObject({voters:5,value:{value:'6C'},everEstablished:true});
    const mutationId=randomUUID(),preview=await store.reverseMerge(mutationId,mergeId);
    expect((await store.reverseMerge(mutationId,mergeId,preview.sha)).applied).toBe(true);
    expect((await store.record(a.id,['PUBLIC'])).ratings?.grade).toMatchObject({voters:5,value:{value:'6B'},editableInRockDev:false});
    expect((await store.record(b.id,['PUBLIC'])).ratings?.grade).toMatchObject({voters:5,value:{value:'6C'},editableInRockDev:false});
    expect((await pool.query('SELECT count(*)::int n FROM climbing.identity_merge_reversals WHERE merge_id=$1',[mergeId])).rows[0].n).toBe(1);
  });
  it('does not overwrite later factual work when reversing a merge',async()=>{
    const a=await create(),b=await create(a.parentId),mergeId=randomUUID();
    const merged=await store.merge(actor,{mutationId:mergeId,sourceId:b.id,targetId:a.id,expectedSourceRevision:b.revision,expectedTargetRevision:a.revision,choices:{}});
    await store.edit(actor,a.id,{mutationId:randomUUID(),expectedRevision:merged.record.revision,patch:{description:'Later independent work'},reset:[]});
    await expect(store.reverseMerge(randomUUID(),mergeId)).rejects.toThrow(/subsequent record changes/);
  });
  it('rebuilds from creation and actual votes, preserving later manual ratings only in history',async()=>{
    const c=await create();
    await pool.query(`UPDATE climbing.records SET state=(state-'startingGrade')||jsonb_build_object('record',jsonb_set(state->'record','{grade}','{"system":"Font","value":"8A"}'::jsonb)) WHERE id=$1`,[c.id]);
    const mutationId=randomUUID(),preview=await upgradeContractV2(pool,mutationId);
    expect(preview.applied).toBe(false);await upgradeContractV2(pool,mutationId,preview.sha256);
    expect((await store.record(c.id,['PUBLIC'])).grade).toEqual({system:'Font',value:'6A'});
    expect((await upgradeContractV2(pool,randomUUID())).changed).toBe(0);
  });
  it('recovers a native RockDev creation grade only from the matching immutable request',async()=>{
    const source=await create(),id=randomUUID(),snapshot=randomUUID(),mutationId=randomUUID();
    const body={drawingDocumentId:randomUUID(),mutationId:randomUUID(),gradeSystem:'Font' as const,gradeValue:'6C',description:'Original'};
    const request={schemaVersion:1 as const,kind:'TOPO_LINE_CREATED' as const,body};
    const legacy={type:'topoLines',data:{id,created_by:randomUUID(),drawing_document_id:body.drawingDocumentId,
      mutation_id:body.mutationId,request_sha256:canonicalHash(request),grade_value:'8A'}};
    await pool.query(`INSERT INTO climbing.records(id,revision,state) SELECT $2,revision,
      jsonb_set(jsonb_set(state-'startingGrade','{record,id}',to_jsonb($2::text)),'{record,grade}','{"system":"Font","value":"8A"}')
      FROM climbing.records WHERE id=$1`,[source.id,id]);
    await pool.query("INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,'{}')",[snapshot,canonicalHash(legacy)]);
    await pool.query(`INSERT INTO climbing.imported_records(record_id,origin,legacy_id,legacy_revision,payload_sha256,payload,snapshot_id)
      VALUES($1,'rockdev',$2,'1',$3,$4,$5)`,[id,'topoLines:'+id,canonicalHash(legacy),legacy,snapshot]);
    const proofs=[{recordId:id,creationRequest:request}];
    await expect(upgradeContractV2(pool,mutationId,undefined,[{recordId:id,creationRequest:{...request,body:{...body,gradeValue:'8A'}}}])).rejects.toThrow(/receipt does not match/);
    expect(CreationEvidenceSchema.safeParse({contract:'rockdev.historical-creation-requests.v1',requests:[
      {recordId:id,creationRequest:{...request,body:{...body,sourceProblemId:id}}}]}).success).toBe(false);
    const missing=await upgradeContractV2(pool,mutationId);
    expect(missing.missingCreationGradeIds).toContain(id);
    const preview=await upgradeContractV2(pool,mutationId,undefined,proofs);
    expect(preview.missingCreationGradeIds).not.toContain(id);
    expect(preview.verifiedLegacyCreations).toBe(1);
    await upgradeContractV2(pool,mutationId,preview.sha256,proofs);
    expect((await store.record(id,['PUBLIC'])).grade).toEqual({system:'Font',value:'6C'});
  });
});
