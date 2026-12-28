import {guideSection} from '../../../src/climbing/guide-access.js';
import {CLIMBING_MIGRATIONS} from '../src/migrations.js';
import {currentTestSchema} from './test-migrations.js';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import type {Contribution} from '../../../src/climbing/record-state.js';
import {newHumanRecord,canonicalValue} from '../../../src/climbing/record-state.js';
import {explorationSummary} from '../../../src/climbing/search-area-exploration.js';
import {createHash} from 'node:crypto';
import {planBackfill,installBackfill} from '../src/backfill.js';
import {repairAutomaticGrouping} from '../src/repair-grouping.js';
import {reconcileOutlines} from '../src/outline-reconciler.js';
import {projectAccess} from '../../../src/climbing/access-projection.js';
import {importFacilities} from '../src/facility-import.js';
import {facilityCreationRecord} from '../../../src/climbing/facility-command.js';
import {emptyFacility} from '../../../src/climbing/facility.js';
import {sourceCredits} from '../../../src/source-credits.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
const suite=connectionString?describe:describe.skip;
suite('climbing database transactions',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-editor',decisionId:'synthetic-platform-decision'};
  const hierarchyRegion=randomUUID(),hierarchyArea=randomUUID(),legacyBusted=randomUUID(),legacyPotential=randomUUID(),unchangedEarly=randomUUID();
  it('imports a public gym idempotently, retains editor corrections and excludes it from natural hierarchy',async()=>{
    const id=randomUUID(),record={...facilityCreationRecord(id,'Public board studio'),visibility:'PUBLIC' as const,
      spatial:{point:{type:'Point' as const,coordinates:[-9.13,38.74] as [number,number]},footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:30,evidenceIds:[]},
      facility:{...emptyFacility(),status:'OPEN' as const,access:'PUBLIC' as const,boards:['KILTER' as const],verifiedAt:'2026-11-12T00:00:00Z',
        references:[{url:'https://example.com/gym',checkedAt:'2026-11-12T00:00:00Z',note:'Public day passes'}]}};
    const manifest={schemaVersion:1,reviewedAt:'2026-11-12T00:00:00Z',entries:[{revision:1,record}]};
    expect((await importFacilities(pool,'preview',manifest)).results[0]!.outcome).toBe('CREATED');
    await expect(store.record(id,['PUBLIC'])).rejects.toThrow();
    await importFacilities(pool,'apply',manifest);const first=await store.record(id,['PUBLIC']);
    expect((await importFacilities(pool,'apply',manifest)).results[0]!.outcome).toBe('UNCHANGED');
    expect((await store.record(id,['PUBLIC'])).revision).toBe(first.revision);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:first.revision,patch:{name:'Corrected studio name'},reset:[]});
    await importFacilities(pool,'apply',{...manifest,entries:[{revision:2,record:{...record,description:'Updated source'}}]});
    expect(await store.record(id,['PUBLIC'])).toMatchObject({name:'Corrected studio name',description:'Updated source'});
    const updated=await store.record(id,['PUBLIC']);
    await expect(store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:updated.revision,patch:{parentId:id},reset:[]})).rejects.toThrow();
  });
  const record=(id:string,kind:ClimbingRecord['kind']='REGION',parentId:string|null=null)=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId:kind==='SECTOR'&&parentId===null?hierarchyArea:parentId,name:'Synthetic place',description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
  });
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('An isolated climbing_test database is required');
    admin=new pg.Pool({connectionString});database='core_test_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/002_backfill.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/003_read_scope.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/004_projection_scope.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/005_source_ledger.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/006_editor_archive.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/007_editor_evidence.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/008_grouping.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/009_media_providers.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/010_container_levels.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/011_import_findings.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/012_reference_trigger_paths.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/013_outline_reconciler.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/014_approach_terminals.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/015_roped_climbing.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/016_climbing_facilities.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/017_public_records.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/018_rocksuite_climbs.sql',import.meta.url),'utf8'));
    await pool.query(await readFile(new URL('../../../db/climbing/019_climb_preparation.sql',import.meta.url),'utf8'));
    // Exercise the upgrade against a retained legacy projection, not just an empty schema.
    const legacy=newHumanRecord({...facilityCreationRecord(legacyBusted,'Legacy gym'),revision:1,visibility:'PUBLIC'});
    const legacyJson=JSON.parse(JSON.stringify(legacy));legacyJson.record.stage='BUSTED';
    await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[legacyBusted,JSON.stringify(legacyJson)]);
    await pool.query(await readFile(new URL('../../../db/climbing/020_discovery_lead_lifecycle.sql',import.meta.url),'utf8'));
    const potential=newHumanRecord(facilityCreationRecord(legacyPotential,'Legacy potential gym'));
    const potentialJson=JSON.parse(JSON.stringify(potential));potentialJson.record.stage='POTENTIAL_UNVISITED';potentialJson.corrections.stage='POTENTIAL_UNVISITED';
    await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[legacyPotential,JSON.stringify(potentialJson)]);
    await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state) VALUES($1,1,'CREATE','historical','historical',$2,$3)`,[legacyPotential,randomUUID(),JSON.stringify(potentialJson)]);
    await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[unchangedEarly,JSON.stringify(newHumanRecord(facilityCreationRecord(unchangedEarly,'Already early')))]);
    await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state) SELECT id,revision,'CREATE','historical','historical',$2,state FROM climbing.records WHERE id=$1`,[unchangedEarly,randomUUID()]);
    await pool.query(await readFile(new URL('../../../db/climbing/021_retire_potential_stage.sql',import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    // Scope tests share public organizational ancestry; each tested sector
    // still owns its own audience, lifecycle and children.
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:{...record(hierarchyRegion),visibility:'PUBLIC'}},
      {operation:'CREATE',record:{...record(hierarchyArea,'AREA',hierarchyRegion),visibility:'PUBLIC'}},
    ]});
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('archives legacy busted climbing places and retains an audited migration change',async()=>{
    expect(await store.record(legacyBusted,['PUBLIC'],true)).toMatchObject({kind:'CLIMBING_FACILITY',stage:'ARCHIVED',revision:2});
    expect((await pool.query('SELECT actor,revision FROM climbing.changes WHERE record_id=$1',[legacyBusted])).rows)
      .toEqual([{actor:'service:rockexplorer:lead-lifecycle',revision:'2'}]);
    await expect(pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,stage}','"BUSTED"') WHERE id=$1`,[legacyBusted])).rejects.toThrow(/busted_only_search_areas/);
  });
  it('moves only current Potential records to Early, with history and no invented evidence',async()=>{
    const migrated=await store.record(legacyPotential,['PUBLIC']);
    expect(migrated).toMatchObject({stage:'DEVELOPMENT_STARTED',revision:2,establishment:[]});
    expect((await store.record(unchangedEarly,['PUBLIC'])).revision).toBe(1);
    const history=(await pool.query(`SELECT revision,actor,state#>>'{record,stage}' stage FROM climbing.changes WHERE record_id=$1 ORDER BY revision`,[legacyPotential])).rows;
    expect(history).toEqual([{revision:'1',actor:'historical',stage:'POTENTIAL_UNVISITED'},
      {revision:'2',actor:'service:rockexplorer:retire-potential',stage:'DEVELOPMENT_STARTED'}]);
    await expect(pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,stage}','"POTENTIAL_UNVISITED"') WHERE id=$1`,[legacyPotential])).rejects.toThrow(/no_potential_stage/);
    expect((await pool.query('SELECT max(version)::int version FROM climbing.migrations')).rows[0]?.version).toBe(CLIMBING_MIGRATIONS.at(-1)![0]);
  });
  it('atomically consumes the matching search target, keeps place provenance and does not replay revisions',async()=>{
    const area=randomUUID(),sector=randomUUID(),rock=randomUUID(),mutationId=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'CREATE',record:record(sector,'SECTOR')},
      {operation:'CREATE',record:{...record(area,'SEARCH_AREA'),stage:'DEVELOPMENT_STARTED',searchArea:{target:'BOULDER'},
        spatial:{point:null,footprint:{type:'Polygon',coordinates:[[[-9,38],[-8,38],[-8,39],[-9,39],[-9,38]]]},precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]}}}]});
    const input={mutationId,commands:[{operation:'CREATE' as const,record:{...record(rock,'BOULDER',sector),spatial:{point:{type:'Point' as const,coordinates:[-8.5,38.5] as [number,number]},footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:100,evidenceIds:[]}}}]};
    await store.batch(actor,input);
    const lead=await store.record(area,['PUBLIC'],true),created=await store.record(rock,['PUBLIC']);
    expect(lead.searchArea?.consumption).toMatchObject({outcome:'SUCCEEDED',placeId:rock});
    expect(created.discoveryOrigins).toContainEqual(expect.objectContaining({leadId:area,target:'BOULDER'}));
    expect((await store.batch(actor,input)).replayed).toBe(true);
    expect((await store.record(area,['PUBLIC'],true)).revision).toBe(lead.revision);
  });
  it('appends specialist opportunity provenance idempotently and rejects a changed source claim',async()=>{
    const sector=randomUUID(),rock=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'CREATE',record:record(sector,'SECTOR')},{operation:'CREATE',record:record(rock,'BOULDER',sector)}]});
    const request={placeId:rock,origins:[{leadId:'opportunity-1',leadKind:'OPPORTUNITY',scope:'DIRECT',target:'BOULDER',outcome:'SUCCEEDED',consumedAt:'2026-11-14T18:00:00Z',sourceOwner:'ROCKDEV',sourceSha256:'a'.repeat(64)}]};
    await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2)',[rock+'-alias',rock]);
    const first=await store.discoveryOrigins({...request,placeId:rock+'-alias'});expect(first.added).toBe(1);expect(first.placeId).toBe(rock);
    expect(await store.discoveryOrigins(request)).toEqual({...first,added:0});
    await expect(store.discoveryOrigins({...request,origins:[{...request.origins[0],sourceSha256:'b'.repeat(64)}]})).rejects.toThrow(/immutable/);
  });
  it('saves a cliff, route and ordered pitches atomically and rejects a wrong pitch parent',async()=>{
    const sector=randomUUID(),cliff=randomUUID(),route=randomUUID(),pitch=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:record(sector,'SECTOR')},{operation:'CREATE',record:record(cliff,'CLIFF',sector)},
      {operation:'CREATE',record:{...record(route,'ROUTE',cliff),route:{schemaVersion:1,pitchIds:[pitch],pitchSequenceComplete:true,statedPitchCount:1,variantOfId:null,belays:[],startDirections:'',startSegmentIds:[],descents:[]}}},
      {operation:'CREATE',record:{...record(pitch,'PITCH',route),grade:{system:'YDS',value:'5.9'}}},
    ]});
    const rows=(await pool.query("SELECT id,state->'record' record FROM climbing.records WHERE id=ANY($1::text[])",[[cliff,route,pitch]])).rows;
    expect((await pool.query('SELECT target_id FROM climbing.projection_references WHERE record_id=$1',[route])).rows).toContainEqual({target_id:pitch});
    expect(rows).toHaveLength(3);expect(rows.find(r=>r.id===pitch).record.grade.value).toBe('5b/5c');
    await expect(store.create(actor,randomUUID(),record(randomUUID(),'PITCH',cliff))).rejects.toThrow();
  });
  it('rejects every incompatible container parent atomically through commands and the database',async()=>{
    const sector=randomUUID();await store.create(actor,randomUUID(),record(sector,'SECTOR'));
    for(const [kind,parentId] of [['REGION',hierarchyRegion],['AREA',hierarchyArea],['SECTOR',sector]] as const){
      const id=randomUUID();
      await expect(store.create(actor,randomUUID(),record(id,kind,parentId))).rejects.toMatchObject({code:'DELIVERY_CONFLICT'});
      expect((await pool.query('SELECT 1 FROM climbing.records WHERE id=$1',[id])).rowCount).toBe(0);
    }
    // A changed parent's kind also validates its existing children at commit.
    await expect(pool.query("UPDATE climbing.records SET state=jsonb_set(state,'{record,kind}','\"AREA\"') WHERE id=$1",[hierarchyRegion]))
      .rejects.toMatchObject({code:'23514'});
    expect((await store.record(sector,['MEMBERS','PUBLIC'])).parentId).toBe(hierarchyArea);
  });
  it('reports effective cross-app access for public records and archived parents',async()=>{
    const sector=randomUUID(),boulder=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:{...record(sector,'SECTOR'),visibility:'PUBLIC'}},
      {operation:'CREATE',record:{...record(boulder,'BOULDER',sector),visibility:'PUBLIC'}},
    ]});
    expect(await store.sharing(boulder,['PUBLIC','MEMBERS','PRIVATE'])).toMatchObject({id:boulder,audiences:['PUBLIC','MEMBERS','PRIVATE']});
    expect(await store.sharing(boulder,['PUBLIC'])).toMatchObject({audiences:['PUBLIC','MEMBERS','PRIVATE']});
    await store.edit(actor,sector,{mutationId:randomUUID(),expectedRevision:1,patch:{stage:'ARCHIVED'},reset:[]});
    expect(await store.sharing(boulder,['PUBLIC','MEMBERS','PRIVATE'])).toMatchObject({id:boulder,audiences:[]});
  });
  it('commits owner access atomically, replays acknowledgements, accepts unchanged saves and rechecks archived dependencies for new changes',async()=>{
    const owner={id:randomUUID(),decisionId:'synthetic-access',scope:['PUBLIC','MEMBERS','PRIVATE'] as const};
    const sector=randomUUID(),parking=randomUUID(),group=randomUUID(),path=randomUUID(),segment=randomUUID(),observedAt=new Date().toISOString();
    await store.batch(owner,{mutationId:randomUUID(),commands:[{operation:'CREATE',record:{...record(sector,'SECTOR'),
      spatial:{point:{type:'Point',coordinates:[-8,40]},footprint:{type:'Polygon',coordinates:[[[-8.001,39.999],[-7.999,39.999],[-7.999,40.001],[-8.001,40.001],[-8.001,39.999]]]},
        precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]}}}]});
    await store.access(owner,{operation:'CREATE_PARKING',request:{mutationId:randomUUID(),observedAt,parkingId:parking,
      name:'Synthetic parking',placeIds:[sector],location:{type:'Point',coordinates:[-8.01,40]},provenance:{source:'MANUAL'}}});
    const create={operation:'CREATE' as const,request:{mutationId:randomUUID(),observedAt,approachId:group,name:'Synthetic walk',parkingId:parking,
      segments:[{segmentId:segment,sections:[{mode:'FREE' as const,coordinates:[[-8.01,40],[-8,40]] as [number,number][]}]}],
      paths:[{pathId:path,segmentIds:[segment],notes:'',characteristics:[]}],owners:[{sectorId:sector,pathId:path}]}};
    const accepted=await store.access(owner,create);expect(await store.access(owner,create)).toEqual({...accepted,replayed:true});
    const noChange={operation:'UPDATE_PARKING' as const,id:parking,request:{mutationId:randomUUID(),observedAt,expectedRevision:1,
      name:'Synthetic parking',notes:'',placeIds:[sector],location:{type:'Point' as const,coordinates:[-8.01,40] as [number,number]},provenance:{source:'MANUAL' as const},ownerContext:[]}};
    const unchanged=await store.access(owner,noChange);expect(unchanged.revisions.parking).toBe(1);
    expect(await store.access(owner,noChange)).toEqual({...unchanged,replayed:true});
    const a=await store.record(path,owner.scope),s=await store.record(segment,owner.scope),p=await store.record(parking,owner.scope);
    const view=projectAccess([a,s,p]);
    const patch={operation:'PATH' as const,id:group,pathId:path,request:{mutationId:randomUUID(),observedAt,selectedSectorIds:[sector],
      ownerContext:view.ownerContext,notes:{expectedRevision:1,value:'Keep the gate closed'}}};
    expect((await store.access(owner,patch)).revisions['notes:'+path]).toBe(2);
    await expect(store.access(owner,{...patch,request:{...patch.request,mutationId:randomUUID()}})).rejects.toThrow(/changed/);
    const current=await store.record(sector,owner.scope);
    await store.edit(owner,sector,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{stage:'ARCHIVED'},reset:[]});
    const limited={...owner,scope:['PUBLIC','MEMBERS'] as const};
    expect((await store.access(limited,create)).replayed).toBe(true);
    await expect(store.access(limited,{...patch,request:{...patch.request,mutationId:randomUUID(),notes:{expectedRevision:2,value:'Archived edit'}}})).rejects.toThrow(/unavailable/i);
    expect((await store.record(path,owner.scope,true)).description).toBe('Keep the gate closed');
    expect((await store.record(path,owner.scope)).description).toBe('Keep the gate closed');
  });
  it('repairs a proven unrelated regrouping once while preserving later human edits and every original event',async()=>{
    const sector=randomUUID(),other=randomUUID(),eligible=randomUUID(),reassigned=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:record(sector,'SECTOR')},{operation:'CREATE',record:record(other,'SECTOR')}]});
    // Reproduce pre-migration history while installing public current rows.
    for(const id of [eligible,reassigned]){
      const state=newHumanRecord({...record(id,'BOULDER',sector),revision:1});
      await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,JSON.stringify(state)]);
      await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$1)',[id]);
      const legacy={...state,record:{...state.record,visibility:'PRIVATE'}};
      await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,1,'CREATE','synthetic-editor','historical-fixture',$2,$3)`,[id,randomUUID(),JSON.stringify(legacy)]);
    }
    const bad=randomUUID(),root=randomUUID(),area=randomUUID(),split=randomUUID();
    // Reproduce the old source-triggered transaction in immutable history.
    for(const [id,kind,parentId] of [[root,'REGION',null],[area,'AREA',root],[split,'SECTOR',area]] as const){
      const r={...record(id,kind,parentId),revision:1,visibility:'PUBLIC' as const,generated:true,grouping:{membership:'AUTOMATIC' as const,nameComponents:[]}};
      const {id:_id,revision:_revision,...fields}=r;
      const state={record:r,createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{},derivations:fields};
      await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,JSON.stringify(state)]);
      await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$1)',[id]);
      await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,1,'CREATE','service:rockingest','synthetic-source',$2,$3)`,[id,bad,JSON.stringify(state)]);
    }
    for(const id of [eligible,reassigned]){
      const state=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[id])).rows[0].state;
      delete state.corrections.parentId;state.derivations={...state.derivations,parentId:split};state.record.parentId=split;state.record.revision++;
      await pool.query('UPDATE climbing.records SET revision=$2,state=$3 WHERE id=$1',[id,state.record.revision,JSON.stringify(state)]);
      await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,'CONTRIBUTE','service:rockingest','synthetic-source',$3,$4)`,[id,state.record.revision,bad,JSON.stringify(state)]);
    }
    await store.edit(actor,eligible,{mutationId:randomUUID(),expectedRevision:2,patch:{name:'Human name retained'},reset:[]});
    await store.edit(actor,reassigned,{mutationId:randomUUID(),expectedRevision:2,patch:{parentId:other},reset:[]});
    const mutation=randomUUID(),first=await repairAutomaticGrouping(pool,bad,mutation),again=await repairAutomaticGrouping(pool,bad,mutation);
    expect(first.restored).toEqual([expect.objectContaining({id:eligible,from:split,to:sector})]);
    expect(first.skipped).toEqual([expect.objectContaining({id:reassigned})]);
    expect([...first.retired].sort()).toEqual([root,area,split].sort());expect(again).toEqual({...first,replayed:true});
    expect(await store.record(eligible,['PRIVATE','MEMBERS','PUBLIC'])).toMatchObject({parentId:sector,name:'Human name retained'});
    expect(await store.record(reassigned,['PRIVATE','MEMBERS','PUBLIC'])).toMatchObject({parentId:other});
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[bad])).rows[0].n).toBe(5);
    expect((await pool.query('SELECT record_id FROM climbing.aliases WHERE alias=$1',[split])).rows[0].record_id).toBe(split);
    expect((await pool.query('SELECT state#>>\'{record,stage}\' stage FROM climbing.records WHERE id=$1',[split])).rows[0].stage).toBe('ARCHIVED');
    const count=(await pool.query('SELECT count(*)::int n FROM climbing.changes')).rows[0].n;
    await expect(repairAutomaticGrouping(pool,bad,randomUUID())).rejects.toThrow(/eligible/u);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes')).rows[0].n).toBe(count);
  });
  it('archives and restores the shared problem independently of its native drawing, with revision checks and replay',async()=>{
    const sector=randomUUID(),boulder=randomUUID(),problem=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:record(sector,'SECTOR')},{operation:'CREATE',record:record(boulder,'BOULDER',sector)},
      {operation:'CREATE',record:record(problem,'PROBLEM',boulder)}]});
    const command={mutationId:randomUUID(),commands:[{operation:'PROBLEM_LIFECYCLE' as const,id:problem,expectedRevision:1,action:'ARCHIVE' as const}]};
    const archived=await store.batch(actor,command);expect(archived.records[0]).toMatchObject({id:problem,stage:'ARCHIVED',parentId:boulder,revision:2});
    expect(await store.batch(actor,command)).toEqual({...archived,replayed:true});
    await expect(store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'PROBLEM_LIFECYCLE',id:problem,expectedRevision:1,action:'RESTORE'}]}))
      .rejects.toThrow(/changed/i);
    const restored=await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'PROBLEM_LIFECYCLE',id:problem,expectedRevision:2,action:'RESTORE'}]});
    expect(restored.records[0]).toMatchObject({stage:'DEVELOPMENT_ADVANCED',parentId:boulder});
    await expect(store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'PROBLEM_LIFECYCLE',id:boulder,expectedRevision:1,action:'ARCHIVE'}]}))
      .rejects.toThrow(/requires a climb/i);
  });
  it('dates a corrected position by the edit that set it, across calls, unrelated edits and a later move',async()=>{
    const id=randomUUID(),source=randomUUID(),{id:_,revision:__,...base}=record(id,'PLACE');
    const at=(x:number)=>({...base.spatial,point:{type:'Point' as const,coordinates:[x,39] as [number,number]},precision:'APPROXIMATE' as const});
    const fields={...base,sources:[{sourceId:source,subjectId:'printed-place'}],spatial:at(-8)};
    await store.contribution(actor,randomUUID(),id,{key:'corrected-'+id,revision:1,withdrawn:false,fields,claimIds:[]});
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{spatial:at(-8.001)},reset:[]});
    const first=await store.correctedPositions(source);
    expect(first).toEqual([expect.objectContaining({subjectId:'printed-place',point:[-8.001,39]})]);
    expect(await store.correctedPositions(source)).toEqual(first);
    // An unrelated edit is not a move: the time stays that of the edit that set the point.
    await new Promise(resolve=>setTimeout(resolve,20));
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:2,patch:{name:'Renamed place'},reset:[]});
    expect((await store.correctedPositions(source))[0]!.correctedAt).toBe(first[0]!.correctedAt);
    // A new point is a new correction with its own time.
    await new Promise(resolve=>setTimeout(resolve,20));
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:3,patch:{spatial:at(-8.002)},reset:[]});
    const moved=(await store.correctedPositions(source))[0]!;
    expect(moved.point).toEqual([-8.002,39]);expect(Date.parse(moved.correctedAt)).toBeGreaterThan(Date.parse(first[0]!.correctedAt));
  });
  it('credits guidebook imports and retained RockDev edits independently of service updates',async()=>{
    const id=randomUUID(),source=randomUUID(),editor={id:randomUUID(),decisionId:'synthetic-editor-authorization'},
      importer={id:randomUUID(),decisionId:'synthetic-source-approval'},
      service={id:'service:synthetic-reconciliation',decisionId:'synthetic-service-authorization'};
    const {id:_,revision:__,...base}=record(id,'REGION');
    const claim:Contribution={key:'guide-'+id,revision:1,withdrawn:false,claimIds:[],
      fields:{...base,sources:[{sourceId:source,subjectId:id,title:'Cabo da Roca'}]}};
    await store.contribution(importer,randomUUID(),id,claim);
    const credits=async()=>sourceCredits((await store.explorer(['PUBLIC'])).item(id)!);
    expect(await credits()).toEqual([{label:'Cabo da Roca'}]);
    // Service maintenance may change a record, but does not author RockDev evidence.
    await store.edit(service,id,{mutationId:randomUUID(),expectedRevision:1,patch:{description:'Service projection'},reset:[]});
    expect(await credits()).toEqual([{label:'Cabo da Roca'}]);
    await store.edit(editor,id,{mutationId:randomUUID(),expectedRevision:2,patch:{name:'Field name'},reset:[]});
    expect(await credits()).toEqual([{label:'Cabo da Roca'},{label:'RockDev'}]);
    // Later source refreshes and resetting a value cannot erase the editing history.
    await store.contribution(importer,randomUUID(),id,{...claim,revision:2,fields:{...claim.fields,description:'Later source edition'}});
    const current=await store.record(id,['PUBLIC']);
    await store.edit(editor,id,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{},reset:['name']});
    expect(await credits()).toEqual([{label:'Cabo da Roca'},{label:'RockDev'}]);
    await store.contribution(importer,randomUUID(),id,{...claim,revision:3,withdrawn:true});
    expect((await store.record(id,['PUBLIC'])).sources).toEqual([]);
    expect(await credits()).toEqual([{label:'Cabo da Roca'},{label:'RockDev'}]);
    const created=randomUUID();await store.create(editor,randomUUID(),record(created,'REGION'));
    expect(sourceCredits((await store.explorer(['PUBLIC'])).item(created)!)).toEqual([{label:'RockDev'}]);
  });
  it('preserves explicit pre-cutover human-edit evidence without crediting untouched migrated imports',async()=>{
    const snapshot=randomUUID();
    await pool.query('INSERT INTO climbing.backfills(snapshot_id,snapshot_sha256,receipt) VALUES($1,$2,$3)',[snapshot,'a'.repeat(64),{}]);
    const cases=[{origin:'rockdb',type:'nodes',data:{provenance:{humanEdited:true}},edited:true},
      {origin:'rockdb',type:'nodes',data:{provenance:{humanEdited:false}},edited:false},
      {origin:'rockdev',type:'containers',data:{last_human_editor_id:randomUUID()},edited:true},
      {origin:'rockdev',type:'containers',data:{last_human_editor_id:null},edited:false}];
    for(const scenario of cases){
      const id=randomUUID(),{id:_,revision:__,...base}=record(id,'REGION');
      await store.contribution({id:'migration:climbing-core',decisionId:'retained-export'},randomUUID(),id,
        {key:'legacy-'+id,revision:1,withdrawn:false,claimIds:[],fields:{...base,sources:[{sourceId:'legacy-guide',subjectId:id,title:'Sintra'}]}});
      const payload={type:scenario.type,data:{id,...scenario.data}},sha=createHash('sha256').update(canonicalValue(payload)).digest('hex');
      await pool.query(`INSERT INTO climbing.imported_records(record_id,origin,legacy_id,legacy_revision,payload_sha256,payload,snapshot_id)
        VALUES($1,$2,$3,'1',$4,$5,$6)`,[id,scenario.origin,scenario.type+':'+id,sha,payload,snapshot]);
      const credits=sourceCredits((await new ClimbingStore(pool).explorer(['PUBLIC'])).item(id)!);
      expect(credits).toEqual([{label:'Sintra'},...(scenario.edited?[{label:'RockDev'}]:[])]);
    }
  });
  it('does not turn inherited publication changes into an editor credit on every child',async()=>{
    const parent=randomUUID(),child=randomUUID(),editor={id:randomUUID(),decisionId:'synthetic-editor-authorization'};
    await store.create(editor,randomUUID(),record(parent,'REGION'));
    const {id:_,revision:__,...fields}=record(child,'AREA',parent);
    await store.contribution(editor,randomUUID(),child,{key:'guide-'+child,revision:1,withdrawn:false,claimIds:[],
      fields:{...fields,sources:[{sourceId:'guide',subjectId:child,title:'Cabo da Roca'}]}});
    await store.edit(editor,parent,{mutationId:randomUUID(),expectedRevision:1,patch:{stage:'ARCHIVED'},reset:[]});
    await store.edit(editor,parent,{mutationId:randomUUID(),expectedRevision:2,patch:{stage:'DEVELOPMENT_ADVANCED'},reset:[]});
    expect((await store.record(child,['PUBLIC'])).revision).toBeGreaterThan(1);
    expect(sourceCredits((await store.explorer(['PUBLIC'])).item(child)!)).toEqual([{label:'Cabo da Roca'}]);
  });
  it('authorizes evidence against the current ancestor chain even after a successful read',async()=>{
    const parent=randomUUID(),child=randomUUID();
    await store.create(actor,randomUUID(),record(parent,'REGION'));
    await store.create(actor,randomUUID(),record(child,'AREA',parent));
    expect((await store.evidence(child,['PUBLIC'])).id).toBe(child);
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:1,patch:{stage:'ARCHIVED'},reset:[]});
    await expect(store.evidence(child,['PUBLIC'])).rejects.toThrow(/unavailable/i);
    await expect(store.evidence(child,[])).rejects.toThrow(/unavailable/i);
    expect((await store.evidence(child,['PUBLIC'],true)).id).toBe(child);
  });
  it('binds source review to the current authorized revision, including retained archived corrections',async()=>{
    const id=randomUUID(),{id:_,revision:__,...fields}=record(id,'PLACE'),claim:Contribution={key:'review-source',revision:1,withdrawn:false,fields,claimIds:[]};
    await store.contribution(actor,randomUUID(),id,claim);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Field spelling'},reset:[]});
    const review=await store.sourceReview(id,['PUBLIC','MEMBERS']);
    expect(review).toMatchObject({id,revision:2,evidence:{id,revision:2}});
    expect(review.fields.find(f=>f.field==='name')).toMatchObject({currentValue:'Field spelling',sourceValue:'Synthetic place',corrected:true});
    expect((await store.sourceReview(id,['PUBLIC'])).revision).toBe(2);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:2,patch:{stage:'ARCHIVED'},reset:[]});
    expect((await store.sourceReview(id,['PUBLIC','MEMBERS'])).revision).toBe(3);
    await expect(store.evidence(id,['PUBLIC','MEMBERS'])).rejects.toThrow(/unavailable/i);
  });
  it('edits a retained field basis alongside unrelated edits and rejects stale or invented bases',async()=>{
    const id=randomUUID();await store.create(actor,randomUUID(),record(id));
    const name={mutationId:randomUUID(),expectedRevision:1,field:'NAME' as const,value:'Canonical name'};
    const first=await store.field(actor,id,name);
    const other=await store.field(actor,id,{mutationId:randomUUID(),expectedRevision:1,field:'DESCRIPTION',value:'Concurrent independent text'});
    expect(other.record).toMatchObject({revision:3,name:'Canonical name',description:'Concurrent independent text'});
    expect(await store.field(actor,id,name)).toEqual({...first,replayed:true});
    await expect(store.field(actor,id,{...name,mutationId:randomUUID(),value:'Stale name'})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
    await expect(store.field(actor,id,{...name,mutationId:randomUUID(),expectedRevision:99})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
    expect((await store.record(id,['PUBLIC','MEMBERS'])).revision).toBe(3);
  });
  it('never reinterprets a merged identity as another record with the same revision counter',async()=>{
    const source=randomUUID(),target=randomUUID();
    await store.create(actor,randomUUID(),record(source));await store.create(actor,randomUUID(),record(target));
    await store.merge(actor,{mutationId:randomUUID(),sourceId:source,targetId:target,expectedSourceRevision:1,expectedTargetRevision:1,choices:{}});
    const current=await store.record(source,['PUBLIC','MEMBERS']);expect(current.id).toBe(target);
    await expect(store.field(actor,source,{mutationId:randomUUID(),expectedRevision:1,field:'NAME',value:'Old draft'})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
    await expect(store.edit(actor,source,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{name:'Ambiguous draft'},reset:[]})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
    expect((await store.field(actor,current.id,{mutationId:randomUUID(),expectedRevision:current.revision,field:'NAME',value:'Reviewed survivor'})).record.name).toBe('Reviewed survivor');
  });
  it('attaches immutable media only to its owner, retains proof, and removes human access when hidden',async()=>{
    const id=randomUUID(),other=randomUUID(),asset=randomUUID(),sha='f'.repeat(64),now=Date.now();
    await store.create(actor,randomUUID(),record(id,'SECTOR'),['native:'+id]);await store.create(actor,randomUUID(),record(other,'SECTOR'));
    const request={mutationId:randomUUID(),expectedRevision:1,provider:'ROCKDEV' as const,assetId:asset,versionId:null,visibility:'MEMBERS' as const};
    const proof={requestId:randomUUID(),placeId:'native:'+id,media:{id:asset,assetId:asset,provider:'ROCKDEV' as const,kind:'PHOTO' as const,
      revision:1,problemIds:[],versionId:null,status:'READY' as const,sha256:sha,byteSize:42,mimeType:'image/jpeg'},
      issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString(),proofSha256:'a'.repeat(64)};
    await expect(store.attachMedia(actor,other,request,async()=>proof)).rejects.toThrow(/another climbing record/u);
    const result=await store.attachMedia({...actor,scope:['PUBLIC','MEMBERS']},id,request,async()=>proof);
    expect(result.record.media).toHaveLength(1);expect((await store.explorer(['PUBLIC','MEMBERS'])).media(sha)).toMatchObject({assetId:asset,byteSize:42});
    expect((await pool.query('SELECT provider_evidence FROM climbing.mutations WHERE mutation_id=$1',[request.mutationId])).rows[0].provider_evidence).toEqual(proof);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:2,patch:{stage:'ARCHIVED'},reset:[]});
    expect((await store.explorer(['PUBLIC','MEMBERS'])).media(sha)).toBeNull();
    expect((await store.attachMedia({...actor,scope:['PUBLIC','MEMBERS']},id,request,async()=>proof)).replayed).toBe(true);
  });
  it('synchronizes provider snapshots once while preserving protected media scopes and retained evidence',async()=>{
    const id=randomUUID(),native='native:'+id,asset=randomUUID();
    await store.create(actor,randomUUID(),{...record(id,'SECTOR'),media:[{id:asset,assetId:asset,kind:'PHOTO',revision:1,problemIds:[],visibility:'PRIVATE'}]},[native]);
    const content={provider:'ROCKDEV' as const,placeId:native,revision:'1',assetIds:[asset],media:[{
      id:asset,assetId:asset,provider:'ROCKDEV' as const,kind:'PHOTO' as const,revision:1,versionId:null,status:'READY' as const,
      sha256:'d'.repeat(64),byteSize:42,mimeType:'image/jpeg',problemIds:[]}]};
    const proof={requestId:randomUUID(),content,issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),proofSha256:'f'.repeat(64)};
    const first=await store.syncProviderMedia(content,async()=>proof);
    expect(first.record).toMatchObject({id,visibility:'PUBLIC',media:[{assetId:asset}]});
    expect(await store.syncProviderMedia(content,async()=>{throw Error('Replay must not request new evidence');})).toEqual({...first,replayed:true});
    expect((await store.explorer(['PUBLIC','MEMBERS'])).media('d'.repeat(64))).toBeNull();
    expect((await pool.query("SELECT actor,provider_evidence FROM climbing.mutations WHERE actor='service:media:ROCKDEV' AND provider_evidence->'content'->>'placeId'=$1",[native])).rows)
      .toEqual([{actor:'service:media:ROCKDEV',provider_evidence:proof}]);
    await expect(store.syncProviderMedia({...content,media:[]},async()=>({...proof,content:{...content,media:[]}}))).rejects.toMatchObject({code:'DELIVERY_CONFLICT'});
    const removed={...content,revision:'2',media:[]};
    expect((await store.syncProviderMedia(removed,async()=>({...proof,content:removed}))).record.media).toEqual([]);
    const changed={...content,revision:'3'};
    await expect(store.syncProviderMedia(changed,async()=>proof)).rejects.toMatchObject({code:'SOURCE_REVISION_CONFLICT'});
  });
  it('commits field observations once with the verified actor and retained uncertainty',async()=>{
    const sector=randomUUID(),id=randomUUID();await store.create(actor,randomUUID(),record(sector,'SECTOR'));
    await store.create(actor,randomUUID(),{...record(id,'BOULDER',sector),stage:'DEVELOPMENT_STARTED'});
    const scope={...actor,scope:['PUBLIC','MEMBERS'] as const},request={mutationId:randomUUID(),expectedRevision:1,observation:{origin:'DEVELOPMENT' as const,
      presence:'PRESENT' as const,position:{type:'Point' as const,coordinates:[-8,40] as [number,number]},horizontalUncertaintyMetres:250,
      containingArea:null,observedAt:new Date().toISOString(),stage:'DEVELOPMENT_ADVANCED' as const}};
    await reconcileOutlines(pool);
    const first=await store.observe(scope,id,request),replay=await store.observe(scope,id,request);
    expect(replay).toEqual({...first,replayed:true});expect(first.record.establishment).toHaveLength(1);
    expect(first.record.establishment[0]?.citationId).toContain('actor:synthetic-editor:');
    expect(first.record.spatial).toMatchObject({precision:'APPROXIMATE',horizontalUncertaintyMetres:250});
    const changes=(await pool.query('SELECT record_id,operation,actor FROM climbing.changes WHERE mutation_id=$1',[request.mutationId])).rows;
    // The observation rewrites only its boulder; the outlines it moved follow once reconciled, as the reconciler.
    expect(changes.map(r=>r.record_id)).toEqual([id]);
    expect(changes.every(r=>r.operation==='OBSERVE'&&r.actor===actor.id)).toBe(true);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.outline_dirty WHERE mutation_id=$1',[request.mutationId])).rows[0].n).toBe(1);
    const pass=await reconcileOutlines(pool);
    expect((await pool.query('SELECT record_id FROM climbing.changes WHERE mutation_id=$1',[pass.mutationId])).rows.map(r=>r.record_id))
      .toEqual(expect.arrayContaining([sector]));
  });
  it('shares record relationships across audience scopes and rejects obsolete visibility edits',async()=>{
    const parent=randomUUID(),id=randomUUID(),scope={...actor,scope:['PUBLIC'] as const};
    await store.create(actor,randomUUID(),record(parent,'SECTOR'));
    const mutation=randomUUID(),input=record(id,'BOULDER',parent),created=await store.create(scope,mutation,input);
    expect(await store.create(scope,mutation,input)).toEqual({...created,replayed:true});
    expect((await store.record(id,['PUBLIC'])).parentId).toBe(parent);
    await expect(store.edit(scope,id,{mutationId:randomUUID(),expectedRevision:1,patch:{visibility:'PRIVATE'} as never,reset:[]})).rejects.toThrow();
    expect((await store.record(id,['PUBLIC'])).revision).toBe(1);
  });
  it('commits one immutable acknowledgement and resolves old aliases',async()=>{
    const id=randomUUID(),mutation=randomUUID(),input=record(id);
    const first=await store.create(actor,mutation,input,['legacy:'+id]);
    expect(first.record.id).toBe(id);expect((await store.create(actor,mutation,input,['legacy:'+id])).replayed).toBe(true);
    expect((await store.record('legacy:'+id,['PUBLIC','MEMBERS'])).id).toBe(id);
    await expect(store.create(actor,mutation,{...input,name:'Different request'},['legacy:'+id])).rejects.toThrow(/mutation identity/u);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE record_id=$1',[id])).rows[0].n).toBe(1);
  });
  it('serializes concurrent edits instead of silently losing one',async()=>{
    const id=randomUUID();await store.create(actor,randomUUID(),record(id));
    const outcomes=await Promise.allSettled(['One','Two'].map(name=>store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{name},reset:[]})));
    expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(r=>r.status==='rejected')).toHaveLength(1);
    expect((await store.record(id,['PUBLIC','MEMBERS'])).revision).toBe(2);
  });
  it('uses one authorized graph for explorer counts, aliases and media references',async()=>{
    const parent=randomUUID(),child=randomUUID(),hidden=randomUUID(),photo=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:record(parent,'SECTOR')},
      {operation:'CREATE',record:{...record(child,'PROBLEM',parent),media:[]}},
      {operation:'CREATE',record:{...record(hidden,'PROBLEM',parent),visibility:'PUBLIC'}},
    ]});
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{media:[
      {id:photo,assetId:photo,kind:'TOPO',revision:1,problemIds:[hidden]},
    ]}});
    const members=await store.explorer(['PUBLIC','MEMBERS']);
    expect(members.page({within:parent}).items.map(i=>i.id).sort()).toEqual([child,parent,hidden].sort());
    expect(members.item(parent)?.media).toHaveLength(1);expect(members.item(hidden)?.id).toBe(hidden);
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:2,reset:[],patch:{stage:'ARCHIVED'}});
    const after=await store.explorer(['PUBLIC','MEMBERS']);
    expect(after.revision).not.toBe(members.revision);
    expect(after.page({within:parent})).toMatchObject({items:[],total:0,unlocated:0});
    expect(after.item(child)).toBeNull();
  });
  it('publishes a physical trail edit to the public reader and RockDev replica with one revision',async()=>{
    const id=randomUUID(),sourceId=randomUUID(),coordinates:[number,number][]=[[-9,38],[-9.001,38],[-9.002,38]];
    const section=guideSection(coordinates,id,{sourceId,edition:randomUUID(),evidenceId:randomUUID(),recordedAt:'2026-10-01T00:00:00Z'});
    const input={...record(id),kind:'PATH_SEGMENT' as const,sources:[{sourceId,subjectId:randomUUID()}],
      line:{type:'LineString' as const,coordinates},pathSections:[section]};
    await store.create(actor,randomUUID(),input);
    const before=await store.replica('rockdev-cache','0',250);
    const changed=[coordinates[0]!,[-9.001,38.0002] as [number,number],coordinates[2]!];
    const command={recordId:id,mutationId:randomUUID(),expectedRevision:1,sections:[{...section,coordinates:changed,path:{...section.path!,revision:2}}]};
    await expect(store.updateTrailSections({...command,sections:[{...section,coordinates:changed}]})).rejects.toThrow(/new section revision/);
    await expect(store.updateTrailSections(command)).resolves.toEqual({status:'APPLIED',revision:2});
    expect(await store.updateTrailSections(command)).toEqual({status:'STALE',revision:2});
    const replica=await store.replica('rockdev-cache',before.through,250);
    expect(replica.entries.find(e=>e.id===id)?.record).toMatchObject({revision:2,line:{coordinates:changed}});
    const detail=(await store.explorer(['PUBLIC'])).item(id);
    expect(detail?.view).toMatchObject({record:{revision:2,line:{coordinates:changed}}});
  });
  it('exports current replicas with archive availability and only community-needed fields',async()=>{
    const parent=randomUUID(),child=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'CREATE',record:{...record(parent,'SECTOR'),description:'Private field notes'}},
      {operation:'CREATE',record:record(child,'PROBLEM',parent)}]});
    const before=await store.replica('rockdb-community','0',250);
    expect(before.consumer).toBe('rockdb-community');
    const value=before.entries.find(e=>e.id===parent)!;
    expect(value).toMatchObject({available:true});expect(value).not.toHaveProperty('record');expect(value).not.toHaveProperty('description');
    const enriched=await store.replica('rockdb-community','0',250,2);
    expect(enriched).toMatchObject({schemaVersion:2});
    expect(enriched.entries.find(e=>e.id===child)).toMatchObject({quality:null,sources:[]});
    expect(before.entries.find(e=>e.id===child)).not.toHaveProperty('quality');
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{stage:'ARCHIVED'}});
    const after=await store.replica('rockdev-cache',before.through,250);
    expect(after.entries.filter(e=>e.id===parent||e.id===child).every(e=>!e.available)).toBe(true);
    expect(after.entries.find(e=>e.id===parent)).toMatchObject({record:{stage:'ARCHIVED',description:'Private field notes'}});
    expect(after.entries.find(e=>e.id===child)).toMatchObject({record:{stage:'DEVELOPMENT_ADVANCED'}});
  });
  it('refreshes concurrent audience snapshots after archiving an unlocated branch without invalidating unrelated outlines',async()=>{
    const root=randomUUID(),area=randomUUID(),sector=randomUUID(),boulder=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:record(root)},{operation:'CREATE',record:record(area,'AREA',root)},
      {operation:'CREATE',record:record(sector,'SECTOR',area)},{operation:'CREATE',record:record(boulder,'BOULDER',sector)},
    ]});
    const unrelated=await store.record(hierarchyRegion,['PUBLIC','MEMBERS']);
    const scopes=[['PUBLIC','MEMBERS'],['PUBLIC','MEMBERS','PRIVATE']] as const;
    await Promise.all(scopes.flatMap(scope=>[false,true].map(archived=>store.explorer(scope,archived))));
    await store.edit(actor,root,{mutationId:randomUUID(),expectedRevision:1,patch:{stage:'ARCHIVED'},reset:[]});
    const [members,privateActive,privateArchive]=await Promise.all([
      store.explorer(scopes[0],true),store.explorer(scopes[1]),store.explorer(scopes[1],true)]);
    expect(members.item(boulder)?.id).toBe(boulder);expect(privateActive.item(boulder)).toBeNull();
    expect(privateArchive.item(boulder)?.path.map(p=>p.id)).toEqual([root,area,sector,boulder]);
    expect((await store.record(hierarchyRegion,['PUBLIC','MEMBERS'])).revision).toBe(unrelated.revision);
  });
  it('emits a replica revision when an unchanged source adopts another saved alias',async()=>{
    const id=randomUUID(),{id:_id,revision:_revision,...fields}=record(id),contribution:Contribution={key:'test-source:'+id,revision:1,withdrawn:false,fields,claimIds:[]};
    await store.contribution(actor,randomUUID(),id,contribution);
    const before=await store.replica('rockdev-cache','0',250),client=await pool.connect();
    try{await client.query('BEGIN');await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      await store.projectSources(client,actor,randomUUID(),[{id,contribution,aliases:['new-saved-link:'+id]}]);await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    const after=await store.replica('rockdev-cache',before.through,250),changed=after.entries.find(e=>e.id===id)!;
    expect(changed).toMatchObject({revision:2});expect(changed.aliases).toContain('new-saved-link:'+id);
  });
  it('creates an editor hierarchy as one replayable command even when children precede parents',async()=>{
    const sector=randomUUID(),boulder=randomUUID(),mutationId=randomUUID();
    const commands=[{operation:'CREATE' as const,record:record(boulder,'BOULDER',sector)},
      {operation:'CREATE' as const,record:record(sector,'SECTOR')}];
    const first=await store.batch(actor,{mutationId,commands});expect(first.records.map((r:ClimbingRecord)=>r.id)).toEqual([boulder,sector]);
    expect(await store.batch(actor,{mutationId,commands})).toEqual({...first,replayed:true});
    expect((await store.record(boulder,['PUBLIC','MEMBERS'])).parentId).toBe(sector);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[mutationId])).rows[0].n).toBe(2);
  });
  it('persists qualified observations and edits one information group through the owner field command',async()=>{
    const sector=randomUUID(),boulder=randomUUID(),problem=randomUUID();
    const climb=ClimbingRecordSchema.parse({...record(problem,'PROBLEM',boulder),grade:{system:'Font',value:'Proj'},
      characteristics:[{key:'WALL_ANGLE',valueSchemaVersion:1,value:{observations:[
        {text:'Slab below the break.',types:['SLAB'],sourceId:'guide'},{text:'Steep finish.',types:['OVERHANG']}]}}],
      information:{schemaVersion:1,history:[{id:'fa',kind:'FIRST_ASCENT',text:'First climbed by Ana.',dateText:'about 1998'}],
        descents:[{id:'exit',text:'Descend on the right.'}]}});
    await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'CREATE',record:record(sector,'SECTOR')},{operation:'CREATE',record:record(boulder,'BOULDER',sector)},
      {operation:'CREATE',record:climb}]});
    const edit={field:'INFORMATION' as const,key:'descents' as const,expectedRevision:1,mutationId:randomUUID(),
      value:[{id:'exit',kind:'DOWNCLIMB' as const,text:'Downclimb the slab on the right.'}]};
    await store.field(actor,problem,edit);
    const updated=await store.record(problem,['PUBLIC']);
    expect(updated.information).toEqual({...climb.information,descents:edit.value});
    expect(updated.characteristics).toEqual(climb.characteristics);expect(updated.grade?.value).toBe('Proj');
    expect((await store.explorer(['PUBLIC'])).item(problem)?.details.information).toEqual(updated.information);
    const replica=await store.replica('rockdev-cache','0',250);
    expect(replica.entries.find(entry=>entry.id===problem)?.record?.information).toEqual(updated.information);
  });
  it('rolls back every edit in a batch when one revision or relationship is invalid',async()=>{
    const one=randomUUID(),two=randomUUID();await store.create(actor,randomUUID(),record(one));await store.create(actor,randomUUID(),record(two));
    const mutationId=randomUUID();
    await expect(store.batch(actor,{mutationId,commands:[
      {operation:'EDIT',id:one,edit:{expectedRevision:1,patch:{name:'Uncommitted'},reset:[]}},
      {operation:'EDIT',id:two,edit:{expectedRevision:0,patch:{name:'Stale'},reset:[]}},
    ]})).rejects.toThrow(/record changed/u);
    expect((await store.record(one,['PUBLIC','MEMBERS'])).name).toBe('Synthetic place');
    expect((await pool.query('SELECT count(*)::int n FROM climbing.mutations WHERE mutation_id=$1',[mutationId])).rows[0].n).toBe(0);
    await expect(store.batch(actor,{mutationId,commands:[{operation:'EDIT',id:one,
      edit:{expectedRevision:1,patch:{parentId:two},reset:[]}},{operation:'EDIT',id:two,
      edit:{expectedRevision:1,patch:{parentId:one},reset:[]}}]})).rejects.toThrow(/immediate parent level/u);
    expect((await store.record(one,['PUBLIC','MEMBERS'])).parentId).toBeNull();expect((await store.record(two,['PUBLIC','MEMBERS'])).parentId).toBeNull();
  });
  it('preserves human edits through source replay and withdrawal',async()=>{
    const id=randomUUID(),{id:_id,revision:_revision,...fields}=record(id);
    const claim:Contribution={key:'source:'+id,revision:1,withdrawn:false,fields,claimIds:['evidence']};
    await store.contribution(actor,randomUUID(),id,claim);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Human correction'},reset:[]});
    await store.contribution(actor,randomUUID(),id,{...claim,revision:2,fields:{...fields,name:'New source spelling'}});
    expect((await store.record(id,['PUBLIC','MEMBERS'])).name).toBe('Human correction');
    await store.contribution(actor,randomUUID(),id,{...claim,revision:3,withdrawn:true});
    expect((await store.record(id,['PUBLIC'])).name).toBe('Human correction');
    expect((await store.record(id,['PRIVATE'])).name).toBe('Human correction');
  });
  it('does not replay formerly visible record contents after access is withdrawn',async()=>{
    const id=randomUUID(),created=await store.create(actor,randomUUID(),{...record(id),visibility:'PUBLIC'});
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{stage:'ARCHIVED',description:'Archived correction'},reset:[]});
    const feed=await store.changes(['PUBLIC'],String(BigInt(created.sequence)-1n));
    const own=feed.changes.filter(change=>change.id===id);expect(own.length).toBeGreaterThan(0);
    expect(own.every(change=>change.record===null&&change.learning===null)).toBe(true);
    expect(JSON.stringify(feed)).not.toContain('Archived correction');
  });
  it('allows scoped editor recovery of an archived hierarchy while ordinary reads still exclude it',async()=>{
    const parent=randomUUID(),child=randomUUID();
    await store.create(actor,randomUUID(),{...record(parent,'SECTOR'),visibility:'PUBLIC'});
    await store.create(actor,randomUUID(),record(child,'BOULDER',parent));
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:1,patch:{stage:'ARCHIVED'},reset:[]});
    await expect(store.record(child,['PUBLIC','MEMBERS','PRIVATE'])).rejects.toThrow(/unavailable/u);
    expect((await store.record(child,['PUBLIC','MEMBERS'],true)).id).toBe(child);
    expect((await store.record(parent,['PUBLIC','MEMBERS','PRIVATE'],true)).stage).toBe('ARCHIVED');
    expect((await store.record(child,['PUBLIC','MEMBERS','PRIVATE'],true)).id).toBe(child);
    expect((await store.page(['PUBLIC','MEMBERS'],'',250,true)).records.some(r=>r.id===child)).toBe(true);
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:2,patch:{stage:'DEVELOPMENT_ADVANCED'},reset:[]});
    expect((await store.record(child,['PUBLIC','MEMBERS','PRIVATE'])).id).toBe(child);
  });
  it('rolls back orphan references and alias collisions atomically',async()=>{
    const existing=randomUUID();await store.create(actor,randomUUID(),record(existing),['occupied']);
    const id=randomUUID();await expect(store.create(actor,randomUUID(),record(id),['occupied'])).rejects.toThrow(/another record/u);
    await expect(store.record(id,['PUBLIC','MEMBERS'])).rejects.toThrow(/unavailable/u);
    await expect(store.create(actor,randomUUID(),record(randomUUID(),'BOULDER','missing-sector'))).rejects.toThrow(/relationship/u);
  });
  it('completes unlocated creation and partial reparenting atomically',async()=>{
    const id=randomUUID(),mutationId=randomUUID();
    const first=await store.create(actor,mutationId,record(id,'BOULDER'));
    expect(first.record.parentId).not.toBeNull();
    expect((await pool.query('SELECT count(*)::int n FROM climbing.mutations WHERE mutation_id=$1',[mutationId])).rows[0].n).toBe(1);
    const sector=first.record.parentId!,before=await store.record(sector,['PUBLIC']);
    const changed=await store.batch(actor,{mutationId:randomUUID(),commands:[
      {operation:'EDIT',id,edit:{expectedRevision:first.record.revision,patch:{name:'Saved together'},reset:[]}},
      {operation:'EDIT',id:sector,edit:{expectedRevision:before.revision,patch:{parentId:null},reset:[]}},
    ]});
    expect((await store.record(id,['PUBLIC']))).toMatchObject({name:'Saved together',parentId:sector});
    expect((await store.record(sector,['PUBLIC'])).parentId).not.toBeNull();
    expect(changed.replayed).toBe(false);
  });
  it('shares ancestors, parking links and topo routes while retaining media privacy',async()=>{
    const secret=randomUUID(),visible=randomUUID(),child=randomUUID(),parking=randomUUID(),problem=randomUUID();
    await store.create(actor,randomUUID(),{...record(secret,'SECTOR'),visibility:'PUBLIC'});
    await store.create(actor,randomUUID(),{...record(visible,'SECTOR'),visibility:'PUBLIC'});
    const created=await store.create(actor,randomUUID(),{...record(child,'BOULDER',secret),visibility:'PUBLIC'});
    expect((await store.record(child,['PUBLIC'])).id).toBe(child);
    expect((await store.page(['PUBLIC'])).records.some(r=>r.id===child)).toBe(true);
    const feed=await store.changes(['PUBLIC'],String(BigInt(created.sequence)-1n));
    expect(feed.changes.some(c=>c.id===child)).toBe(true);
    await store.create(actor,randomUUID(),{...record(parking,'PARKING'),visibility:'PUBLIC',sectorIds:[secret,visible]});
    expect((await store.record(parking,['PUBLIC'])).sectorIds.sort()).toEqual([secret,visible].sort());
    await store.create(actor,randomUUID(),{...record(problem,'PROBLEM',visible),visibility:'PUBLIC'});
    await store.edit(actor,visible,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{media:[{
      id:'secret-topo',kind:'TOPO',assetId:'private-asset',revision:1,problemIds:[problem]}]}});
    expect((await store.record(visible,['PUBLIC'])).media).toHaveLength(1);
    expect((await store.record(visible,['PUBLIC','PRIVATE'])).media).toHaveLength(1);
    await store.edit(actor,visible,{mutationId:randomUUID(),expectedRevision:2,reset:[],patch:{media:[{
      id:'draft-photo',kind:'PHOTO',assetId:'private-photo',revision:1,problemIds:[],visibility:'PRIVATE'}]}});
    expect((await store.record(visible,['PUBLIC'])).media).toEqual([]);
    expect((await store.record(visible,['PUBLIC','PRIVATE'])).media).toHaveLength(1);
  });
  it('withdraws and restores cached descendants when their parent is archived and restored',async()=>{
    const parent=randomUUID(),child=randomUUID();
    await store.create(actor,randomUUID(),{...record(parent,'SECTOR'),visibility:'PUBLIC'});
    const created=await store.create(actor,randomUUID(),{...record(child,'BOULDER',parent),visibility:'PUBLIC'});
    const hidden=await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{stage:'ARCHIVED'}});
    expect((await store.changes(['PUBLIC'],created.sequence)).changes).toContainEqual(expect.objectContaining({id:child,record:null}));
    await store.edit(actor,parent,{mutationId:randomUUID(),expectedRevision:2,reset:[],patch:{stage:'DEVELOPMENT_ADVANCED'}});
    expect((await store.changes(['PUBLIC'],hidden.sequence)).changes).toContainEqual(expect.objectContaining({id:child,record:expect.objectContaining({id:child})}));
  });
  it('checks the existing children when a parent changes kind',async()=>{
    const region=randomUUID(),area=randomUUID();await store.create(actor,randomUUID(),record(region));
    await store.create(actor,randomUUID(),record(area,'AREA',region));
    await expect(store.edit(actor,region,{mutationId:randomUUID(),expectedRevision:1,patch:{kind:'PARKING'},reset:[]})).rejects.toThrow(/climbing relationship|requires a region/u);
    expect((await store.record(region,['PUBLIC','MEMBERS'])).kind).toBe('REGION');
  });
  it('refreshes cached topo and parking fields when a referenced record is archived',async()=>{
    const sector=randomUUID(),boulder=randomUUID(),problem=randomUUID(),parking=randomUUID();
    await store.create(actor,randomUUID(),{...record(sector,'SECTOR'),visibility:'PUBLIC'});
    await store.create(actor,randomUUID(),{...record(boulder,'BOULDER',sector),visibility:'PUBLIC'});
    await store.create(actor,randomUUID(),{...record(problem,'PROBLEM',boulder),visibility:'PUBLIC'});
    await store.create(actor,randomUUID(),{...record(parking,'PARKING'),visibility:'PUBLIC',sectorIds:[sector]});
    const before=await store.edit(actor,boulder,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{media:[{
      id:'formerly-visible-topo',kind:'TOPO',assetId:'published-topo',revision:1,problemIds:[problem]}]}});
    expect((await store.record(boulder,['PUBLIC'])).media).toHaveLength(1);
    const hidden=await store.edit(actor,problem,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{stage:'ARCHIVED'}});
    const changes=(await store.changes(['PUBLIC'],before.sequence)).changes;
    expect(changes).toContainEqual(expect.objectContaining({id:boulder,record:expect.objectContaining({revision:3,media:[]})}));
    await store.edit(actor,sector,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{stage:'ARCHIVED'}});
    expect((await store.changes(['PUBLIC'],hidden.sequence)).changes)
      .toContainEqual(expect.objectContaining({id:parking,record:expect.objectContaining({sectorIds:[]})}));
  });
  it('never replays previously public media or superseded text into a current public cache',async()=>{
    const id=randomUUID();
    const created=await store.create(actor,randomUUID(),{...record(id),visibility:'PUBLIC',description:'Superseded explanation',
      media:[{id:'private-photo',kind:'PHOTO',assetId:'must-not-leak',revision:1,problemIds:[],visibility:'PUBLIC'}]});
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{description:'Published explanation',media:[]}});
    const feed=await store.changes(['PUBLIC'],String(BigInt(created.sequence)-1n));
    expect(feed.changes.filter(c=>c.id===id).every(c=>c.record?.description==='Published explanation'&&c.record.media.length===0)).toBe(true);
    expect(JSON.stringify(feed)).not.toContain('Superseded explanation');expect(JSON.stringify(feed)).not.toContain('must-not-leak');
    const photo=await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:2,reset:[],patch:{media:[{
      id:'withdrawn-photo',kind:'PHOTO',assetId:'formerly-public',revision:1,problemIds:[],visibility:'PUBLIC'}]}});
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:3,reset:[],patch:{media:[{
      id:'withdrawn-photo',kind:'PHOTO',assetId:'formerly-public',revision:1,problemIds:[],visibility:'PRIVATE'}]}});
    expect(JSON.stringify(await store.changes(['PUBLIC'],String(BigInt(photo.sequence)-1n)))).not.toContain('formerly-public');
  });
  it('merges aliases, children and retained source references in one replayable transaction',async()=>{
    const first=randomUUID(),second=randomUUID(),child=randomUUID();
    await store.create(actor,randomUUID(),record(first),['legacy-first']);
    await store.create(actor,randomUUID(),record(second),['legacy-second']);
    const {id:_id,revision:_revision,...fields}=record(child,'AREA',second);
    await store.contribution(actor,randomUUID(),child,{key:'source-area',revision:1,withdrawn:false,fields,claimIds:['evidence']});
    const merge={mutationId:randomUUID(),sourceId:second,targetId:first,expectedSourceRevision:1,expectedTargetRevision:1,choices:{}};
    const receipt=await store.merge(actor,merge);expect(receipt.record.id).toBe(first);
    expect((await store.merge(actor,merge)).replayed).toBe(true);
    for(const alias of [second,'legacy-first','legacy-second'])expect((await store.record(alias,['PUBLIC','MEMBERS'])).id).toBe(first);
    expect((await store.record(child,['PUBLIC','MEMBERS'])).parentId).toBe(first);
    await store.contribution(actor,randomUUID(),child,{key:'source-area',revision:2,withdrawn:false,fields,claimIds:['new-evidence']});
    expect((await store.record(child,['PUBLIC','MEMBERS'])).parentId).toBe(first);
    expect((await pool.query("SELECT state#>>'{record,stage}' stage FROM climbing.records WHERE id=$1",[second])).rows[0].stage).toBe('ARCHIVED');
  });
  it('requires a deliberate resolution for conflicting human corrections',async()=>{
    const first=randomUUID(),second=randomUUID();
    await store.create(actor,randomUUID(),{...record(first),name:'First'});
    await store.create(actor,randomUUID(),{...record(second),name:'Second'});
    const merge={mutationId:randomUUID(),sourceId:second,targetId:first,expectedSourceRevision:1,expectedTargetRevision:1,choices:{}};
    await expect(store.merge(actor,merge)).rejects.toThrow(/conflicting human field/u);
    expect((await store.record(second,['PUBLIC','MEMBERS'])).name).toBe('Second');
    expect((await store.merge(actor,{...merge,choices:{name:'SOURCE'}})).record.name).toBe('Second');
  });
  it('keeps target descendants public when merging source identities',async()=>{
    const source=randomUUID(),target=randomUUID(),child=randomUUID(),grandchild=randomUUID();
    for(const id of [source,target])await store.create(actor,randomUUID(),record(id,'SECTOR'));
    await store.create(actor,randomUUID(),record(child,'BOULDER',target));
    await store.create(actor,randomUUID(),record(grandchild,'PROBLEM',child));
    await store.merge(actor,{mutationId:randomUUID(),sourceId:source,targetId:target,expectedSourceRevision:1,expectedTargetRevision:1,choices:{}});
    for(const id of [target,child,grandchild])expect((await store.record(id,['PUBLIC'])).visibility).toBe('PUBLIC');
    expect((await store.record(source,['PUBLIC'])).id).toBe(target);
  });
  it('paginates both replicas in numeric sequence order without skipping digit boundaries or gaps',async()=>{
    const expected=(await pool.query(`SELECT c.sequence::text,c.record_id FROM climbing.changes c
      JOIN climbing.records r ON r.id=c.record_id AND r.revision=c.revision ORDER BY c.sequence`)).rows;
    expect(expected.length).toBeGreaterThan(10);
    expect(new Set(expected.map(e=>e.sequence.length)).size).toBeGreaterThan(1);
    for(const consumer of ['rockdev-cache','rockdb-community'] as const){
      let after='0';const seen=new Set<string>();
      for(let offset=0;offset<expected.length;offset+=7){
        const events=expected.slice(offset,offset+7),page=await store.replica(consumer,after,7);
        expect(page.through).toBe(events.at(-1)!.sequence);
        expect(page.entries.map(e=>e.id).sort()).toEqual([...new Set(events.map(e=>e.record_id))].sort());
        expect(page.hasMore).toBe(events.length===7);
        page.entries.forEach(e=>seen.add(e.id));after=page.through;
      }
      expect([...seen].sort()).toEqual([...new Set(expected.map(e=>e.record_id))].sort());
      expect([...seen].sort()).toEqual((await pool.query('SELECT id FROM climbing.records ORDER BY id')).rows.map(r=>r.id));
      expect(await store.replica(consumer,after,7)).toMatchObject({through:after,hasMore:false,entries:[]});
    }
  });
  it('compacts repeated history and redelivers an already consumed identity after a later edit',async()=>{
    const id=randomUUID(),after=(await pool.query('SELECT max(sequence)::text cursor FROM climbing.changes')).rows[0].cursor;
    await store.create(actor,randomUUID(),record(id));
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Current projection'},reset:[]});
    const page=await store.replica('rockdev-cache',after,1);
    expect(page.entries).toHaveLength(1);expect(page.entries[0]).toMatchObject({id,revision:2,record:{name:'Current projection'}});
    expect((await store.replica('rockdev-cache',page.through,1)).entries).toEqual([]);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:2,patch:{stage:'ARCHIVED'},reset:[]});
    expect((await store.replica('rockdev-cache',page.through,1)).entries).toEqual([
      expect.objectContaining({id,revision:3,available:false,record:expect.objectContaining({stage:'ARCHIVED'})})]);
  });
  it('imports a complete checked snapshot once and rejects omissions or changed originals',async()=>{
    const isolated='backfill_test_'+randomUUID().replaceAll('-',''),url=new URL(connectionString!);
    await admin.query(`CREATE DATABASE ${isolated}`);url.pathname='/'+isolated;
    const db=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    try{
      await db.query('CREATE EXTENSION postgis');
      for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql'])await db.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
      const hash=(v:unknown)=>createHash('sha256').update(canonicalValue(v)).digest('hex');
      const payload={id:'old-region',name:'Synthetic place'},original={origin:'rockdev',id:'old-region',revision:'7',payload,sha256:hash(payload)};
      const snapshot={snapshotId:randomUUID(),capturedAt:new Date().toISOString(),origins:[{application:'rockdev',watermark:'test-only',recordCount:1,exportSha256:hash([original])}],
        entries:[{state:newHumanRecord(record('region')),aliases:['old-region'],originals:[original]}]};
      const plan=planBackfill(snapshot);
      await expect(installBackfill(db,snapshot,'0'.repeat(64))).rejects.toThrow(/reviewed plan/u);
      expect(await installBackfill(db,snapshot,plan.receipt.snapshotSha256)).toMatchObject({records:1,aliases:2,replayed:false});
      expect(await installBackfill(db,snapshot,plan.receipt.snapshotSha256)).toMatchObject({records:1,replayed:true});
      expect((await new ClimbingStore(db).record('old-region',['PUBLIC','MEMBERS'])).id).toBe('region');
      expect(()=>planBackfill({...snapshot,entries:[]})).toThrow(/complete declared export/u);
      const changed=structuredClone(snapshot);changed.entries[0]!.originals[0]!.payload.name='Altered';
      expect(()=>planBackfill(changed)).toThrow(/checksum/u);
    }finally{await db.end();await admin.query(`DROP DATABASE ${isolated}`);}
  });
  // Last on purpose: it reopens every area a first find closed in this database.
  it('with progressive exploration records every find, keeps the area open, measures searched ground and reopens first-find closures once',async()=>{
    const progressive=new ClimbingStore(pool,{progressiveSearchAreas:true});
    const box=(west:number,south:number,east:number,north:number)=>({type:'Polygon' as const,coordinates:[[[west,south],[east,south],[east,north],[west,north],[west,south]]]});
    const searchArea=(id:string,footprint:ReturnType<typeof box>)=>({...record(id,'SEARCH_AREA'),stage:'DEVELOPMENT_STARTED' as const,searchArea:{target:'BOULDER' as const},
      spatial:{point:null,footprint,precision:'UNKNOWN' as const,horizontalUncertaintyMetres:null,evidenceIds:[]}});
    const boulder=(id:string,parent:string,point:[number,number])=>({operation:'CREATE' as const,record:{...record(id,'BOULDER',parent),
      spatial:{point:{type:'Point' as const,coordinates:point},footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:100,evidenceIds:[]}}});
    const open=randomUUID(),closed=randomUUID(),busted=randomUUID(),sector=randomUUID(),old=randomUUID(),first=randomUUID(),second=randomUUID(),third=randomUUID();
    await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'CREATE',record:record(sector,'SECTOR')},
      {operation:'CREATE',record:searchArea(open,box(-7.5,37.5,-7.4,37.6))},{operation:'CREATE',record:searchArea(closed,box(-7.3,37.5,-7.2,37.6))},
      {operation:'CREATE',record:searchArea(busted,box(-7.1,37.5,-7.0,37.6))}]});
    // Before the switch: the first find closes the area, and the new commands are refused.
    await store.batch(actor,{mutationId:randomUUID(),commands:[boulder(old,sector,[-7.25,37.55])]});
    const closure=(await store.record(closed,['PUBLIC'],true)).searchArea!.consumption!;
    expect(closure).toMatchObject({outcome:'SUCCEEDED',placeId:old});
    await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'STAGE',id:busted,expectedRevision:(await store.record(busted,['PUBLIC'],true)).revision,stage:'BUSTED',observedAt:null}]});
    await expect(store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'SEARCH_AREA_EXPLORATION',id:open,expectedRevision:1,action:{type:'COMPLETE'}}]})).rejects.toThrow(/not switched on/);
    await expect(store.reopenFirstFindSearchAreas()).rejects.toThrow(/not switched on/);
    // After it: two finds on two days, the area is still open and holds both.
    const creation={mutationId:randomUUID(),commands:[boulder(first,sector,[-7.45,37.55])]};
    await progressive.batch(actor,creation);
    await progressive.batch(actor,{mutationId:randomUUID(),commands:[boulder(second,sector,[-7.44,37.56])]});
    let lead=await progressive.record(open,['PUBLIC'],true);
    expect(lead.stage).toBe('DEVELOPMENT_STARTED');expect(lead.searchArea?.consumption).toBeUndefined();
    expect(lead.searchArea?.exploration?.discoveries.map(found=>found.placeId)).toEqual([first,second]);
    for(const id of [first,second])expect((await progressive.record(id,['PUBLIC'])).discoveryOrigins).toContainEqual(expect.objectContaining({leadId:open,leadKind:'SEARCH_AREA',target:'BOULDER'}));
    expect((await progressive.batch(actor,creation)).replayed).toBe(true);
    expect((await progressive.record(open,['PUBLIC'],true)).revision).toBe(lead.revision);
    // Two overlapping halves are three quarters of the area, whoever drew them and in whatever order.
    const searched=(geometry:ReturnType<typeof box>)=>({operation:'SEARCH_AREA_EXPLORATION' as const,id:open,expectedRevision:lead.revision,
      action:{type:'SEARCHED' as const,patchId:randomUUID(),geometry,searchedAt:null}});
    await progressive.batch(actor,{mutationId:randomUUID(),commands:[searched(box(-7.5,37.5,-7.45,37.6))]});
    await expect(progressive.batch(actor,{mutationId:randomUUID(),commands:[searched(box(-7.475,37.5,-7.425,37.6))]})).rejects.toThrow(/changed/);
    lead=await progressive.record(open,['PUBLIC'],true);
    await progressive.batch(actor,{mutationId:randomUUID(),commands:[searched(box(-7.475,37.5,-7.425,37.6))]});
    lead=await progressive.record(open,['PUBLIC'],true);
    expect(lead.searchArea?.exploration?.searched.map(patch=>[patch.actorId,patch.whole,patch.revision])).toEqual([[actor.id,false,lead.revision-2],[actor.id,false,lead.revision-1]]);
    expect(explorationSummary(lead)).toMatchObject({state:'OPEN',discoveries:2,searched:{patches:2}});
    expect(explorationSummary(lead).searched.share).toBeCloseTo(0.75,3);
    // A third find after searching: still open, still three quarters searched.
    await progressive.batch(actor,{mutationId:randomUUID(),commands:[boulder(third,sector,[-7.41,37.51])]});
    lead=await progressive.record(open,['PUBLIC'],true);
    expect(explorationSummary(lead)).toMatchObject({state:'OPEN',discoveries:3});expect(explorationSummary(lead).searched.share).toBeCloseTo(0.75,3);
    // The historical migration reopens what only a first find closed, and nothing else.
    const bustedBefore=await progressive.record(busted,['PUBLIC'],true);
    const run=await progressive.reopenFirstFindSearchAreas();
    expect(run.reopened).toContain(closed);expect(run.reopened).not.toContain(busted);expect(run.reopened).not.toContain(open);expect(run.remaining).toBe(0);
    const reopened=await progressive.record(closed,['PUBLIC'],true);
    expect(reopened.stage).toBe('DEVELOPMENT_STARTED');expect(reopened.searchArea?.consumption).toBeUndefined();
    expect(reopened.searchArea?.exploration).toMatchObject({revision:2,searched:[],discoveries:[{placeId:old}],
      reopened:[{basis:'FIRST_FIND_MIGRATION',mutationId:'progressive-reopen:'+closed,consumption:closure}]});
    expect(explorationSummary(reopened)).toMatchObject({state:'OPEN',discoveries:1,searched:{share:null}});
    expect((await progressive.record(old,['PUBLIC'])).discoveryOrigins).toContainEqual(expect.objectContaining({leadId:closed}));
    expect(await progressive.record(busted,['PUBLIC'],true)).toEqual(bustedBefore);
    const history=(await pool.query(`SELECT actor,decision_id,state#>'{record,searchArea,consumption}' consumption FROM climbing.changes WHERE record_id=$1 ORDER BY revision DESC LIMIT 2`,[closed])).rows;
    expect(history[0]).toEqual({actor:'service:climbing:progressive-exploration',decision_id:'progressive-reopen',consumption:null});
    expect(history[1]!.consumption).toEqual(closure);
    // A second run finds nothing to do and writes nothing.
    expect(await progressive.reopenFirstFindSearchAreas()).toEqual({reopened:[],remaining:0});
    expect((await progressive.record(closed,['PUBLIC'],true)).revision).toBe(reopened.revision);
    // Completing closes it for finds until someone reopens it.
    await progressive.batch(actor,{mutationId:randomUUID(),commands:[{operation:'SEARCH_AREA_EXPLORATION',id:closed,expectedRevision:reopened.revision,action:{type:'COMPLETE'}}]});
    await progressive.batch(actor,{mutationId:randomUUID(),commands:[boulder(randomUUID(),sector,[-7.26,37.56])]});
    expect(explorationSummary(await progressive.record(closed,['PUBLIC'],true))).toMatchObject({state:'COMPLETED',discoveries:1});
  });
});
