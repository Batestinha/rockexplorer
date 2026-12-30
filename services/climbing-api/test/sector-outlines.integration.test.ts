import {currentTestSchema} from './test-migrations.js';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {legacyOutlineScope,publicOutlineScope,branchInputs} from '../src/sector-outlines.js';
import {reconcileOutlines,containerProjectionScopeKey} from '../src/outline-reconciler.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('editorial geography and inherited browsing points',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-outline-editor',decisionId:'synthetic-decision'},region=randomUUID(),area=randomUUID();
  const scopes=['PUBLIC','MEMBERS','PRIVATE'] as const;
  const point=(x:number,y=40)=>({type:'Point' as const,coordinates:[x,y] as [number,number]});
  const polygon={type:'Polygon' as const,coordinates:[[[-8.0001,39.9999],[-7.9999,39.9999],[-7.9999,40.0001],[-8.0001,40.0001],[-8.0001,39.9999]]]};
  const record=(kind:ClimbingRecord['kind'],parentId:string|null,id=randomUUID()):ClimbingRecord=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId,name:'Outline fixture',description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  const create=async(r:ClimbingRecord)=>{await store.create(actor,randomUUID(),r);return r.id;};
  const boulder=(parent:string,x:number|null,visibility:ClimbingRecord['visibility']='PUBLIC',y=40)=>{
    const r=record('BOULDER',parent);return {...r,visibility,spatial:{...r.spatial,point:x===null?null:point(x,y),
      precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:50}};
  };
  beforeAll(async()=>{
    const url=new URL(connectionString!);if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated test database required');
    admin=new pg.Pool({connectionString});database='outlines_test_'+randomUUID().replaceAll('-','');await admin.query(`CREATE DATABASE ${database}`);
    url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql','012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);await create(record('REGION',null,region));await create(record('AREA',region,area));
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('derives prepared imported ancestors from positioned rocks, updates cliffs, and removes empty geometry',async()=>{
    const root=record('REGION',null),parent=record('AREA',root.id),sector=record('SECTOR',parent.id),sourceId=randomUUID();
    for(const r of [root,parent,sector]){
      r.sources=[{sourceId,subjectId:randomUUID()}];
      r.container={schemaVersion:1,neighbourEvidenceIds:['source-evidence'],boundary:{basis:'UNKNOWN',evidenceIds:[]},
        guideMaps:{status:'ABSENT',assessment:{reason:'Synthetic original contains no map',sourceDocumentId:randomUUID(),
          sourceSha256:'a'.repeat(64),assessmentId:randomUUID(),evidenceSha256:'b'.repeat(64)}}};
      const {id,revision:_,...fields}=r;
      await store.contribution(actor,randomUUID(),id,{key:'synthetic-prepared-'+id,revision:1,withdrawn:false,fields,claimIds:[]});
    }
    const cliff={...boulder(sector.id,-9.492, 'PUBLIC',38.791),kind:'CLIFF' as const,rock:{schemaVersion:1 as const}};
    await create(cliff);
    const assertBranch=async()=>{
      const records=await Promise.all([root,parent,sector].map(r=>store.record(r.id,scopes)));
      for(const r of records){expect(r.spatial.point).not.toBeNull();expect(r.spatial.footprint).toBeNull();}
      return records;
    };
    const before=await assertBranch();
    expect((await store.record(cliff.id,scopes)).spatial).toEqual(cliff.spatial);
    await reconcileOutlines(pool);
    const moved={...cliff.spatial,point:point(-9.49,38.793)};
    await store.edit(actor,cliff.id,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{spatial:moved}});
    expect((await reconcileOutlines(pool)).bumped).toBeGreaterThanOrEqual(3);
    const after=await assertBranch();after.forEach((r,i)=>expect(r.spatial).not.toEqual(before[i]!.spatial));
    expect((await reconcileOutlines(pool,{force:true})).bumped).toBe(0);
    const retained=(await pool.query('SELECT state FROM climbing.records WHERE id=ANY($1::text[])',[[root.id,parent.id,sector.id]])).rows;
    for(const {state} of retained){expect(state.record.spatial.point).toBeNull();expect(state.contributions[0].fields.spatial.point).toBeNull();}
    await store.edit(actor,cliff.id,{mutationId:randomUUID(),expectedRevision:2,reset:[],patch:{stage:'ARCHIVED'}});
    for(const r of [root,parent,sector])expect((await store.record(r.id,scopes)).spatial).toMatchObject({point:null,footprint:null});
  });
  it('does not locate an unpositioned rock from a stored container pin',async()=>{
    const root=await create(record('REGION',null)),area=await create(record('AREA',root)),sector=record('SECTOR',area);
    sector.spatial={...sector.spatial,point:point(-18,30),footprint:polygon};await create(sector);
    const unknown={...boulder(sector.id,null),rock:{schemaVersion:1 as const}};await create(unknown);
    expect((await store.record(unknown.id,scopes)).spatial.point).toBeNull();
    for(const id of [root,area,sector.id])expect((await store.record(id,scopes)).spatial).toMatchObject({point:null,footprint:null});
  });
  it('projects measured container pins without applying their precision to derived or missing geometry',async()=>{
    const root=record('REGION',null),parent=record('AREA',root.id),sector=record('SECTOR',parent.id);
    const originals=new Map<string,ClimbingRecord['spatial']>();
    for(const r of [root,parent,sector]){
      r.spatial={...r.spatial,point:point(-30,20),precision:'PRECISE',horizontalUncertaintyMetres:2,
        measurement:{method:'GPS',observedAt:'2026-11-16T12:00:00Z'}};
      originals.set(r.id,structuredClone(r.spatial));await create(r);
    }
    const empty=await store.replica('rockdev-cache','0',250);
    for(const r of [root,parent,sector]){
      const shown=(await store.record(r.id,scopes)).spatial;
      expect(shown).toMatchObject({point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null});
      expect(shown.measurement).toBeUndefined();
      expect(empty.entries.find(e=>e.id===r.id)).toMatchObject({record:{spatial:shown}});
    }
    await reconcileOutlines(pool);
    // Simulate a replica established before derived container metadata existed.
    await pool.query('DELETE FROM climbing.outline_watermarks WHERE scope=$1',[containerProjectionScopeKey(scopes)]);
    const cursor=(await pool.query('SELECT max(sequence)::text n FROM climbing.changes')).rows[0].n;
    expect((await reconcileOutlines(pool,{force:true})).reprojected).toBeGreaterThanOrEqual(3);
    expect((await store.replica('rockdev-cache',cursor,250)).entries.map(e=>e.id)).toEqual(expect.arrayContaining([root.id,parent.id,sector.id]));
    expect((await reconcileOutlines(pool,{force:true})).bumped).toBe(0);
    const rock=boulder(sector.id,-31,'PUBLIC',21);await create(rock);
    const located=await store.replica('rockdev-cache','0',250);
    for(const r of [root,parent,sector]){
      const shown=await store.record(r.id,scopes);expect(ClimbingRecordSchema.safeParse(shown).success).toBe(true);
      expect(shown.spatial).toMatchObject({precision:'APPROXIMATE',horizontalUncertaintyMetres:null});
      expect(shown.spatial.point).not.toEqual(originals.get(r.id)!.point);
      expect(shown.spatial.measurement).toBeUndefined();
      expect(located.entries.find(e=>e.id===r.id)).toMatchObject({record:{spatial:shown.spatial}});
      expect((await pool.query("SELECT state#>'{record,spatial}' spatial FROM climbing.records WHERE id=$1",[r.id])).rows[0].spatial)
        .toEqual(originals.get(r.id));
    }
    expect((await store.record(rock.id,scopes)).spatial).toEqual(
      (await pool.query("SELECT state#>'{record,spatial}' spatial FROM climbing.records WHERE id=$1",[rock.id])).rows[0].spatial);
  });
  it('does not expose an unproven all-audience shape after a member changes',async()=>{
    const s=await create(record('SECTOR',area)),rock=await create(boulder(s,-8));
    await pool.query(`${branchInputs('readable_ids')}
      INSERT INTO climbing.outline_shapes(scope,record_id,shape_sha256,point,footprint)
      SELECT $2,parent,fingerprint,anchor,$4 FROM branches WHERE parent=$3`,[scopes,legacyOutlineScope,s,polygon]);
    expect((await store.record(s,scopes)).spatial.footprint).toEqual(polygon);
    const spatial={...boulder(s,-7).spatial};
    await store.edit(actor,rock,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{spatial}});
    expect((await store.record(s,scopes)).spatial).toMatchObject({point:point(-7),footprint:null});
    expect((await store.record(rock,scopes)).spatial).toEqual(spatial);
  });
  it('preserves public display across a rock edit until the resident decides the container',async()=>{
    const s=await create(record('SECTOR',area)),rock=await create(boulder(s,-8));
    await pool.query(`${branchInputs('readable_ids')}
      INSERT INTO climbing.outline_shapes(scope,record_id,shape_sha256,point,footprint)
      SELECT $2,parent,fingerprint,anchor,$4 FROM branches WHERE parent=$3`,
      [scopes,legacyOutlineScope,s,polygon]);
    const attest=execFileSync(process.execPath,['ops/climbing/guide-public-outlines.mjs','--apply'],{encoding:'utf8'})
      .replaceAll(":'frozen_at'",'statement_timestamp()');
    await pool.query(attest);
    await pool.query(attest);
    expect((await pool.query('SELECT record_id FROM climbing.outline_shapes WHERE scope=$1 AND record_id=$2',[publicOutlineScope,s])).rowCount).toBe(1);
    await reconcileOutlines(pool,{force:true});
    const old=(await store.record(s,['PUBLIC'])).spatial;
    expect(old.footprint).toEqual(polygon);
    await store.edit(actor,rock,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{spatial:boulder(s,-7).spatial}});
    await reconcileOutlines(pool,{force:true});
    expect((await store.record(s,['PUBLIC'])).spatial).toEqual(old);
    expect((await store.record(s,scopes)).spatial).toEqual(old);
    const replica=await store.replica('rockdev-cache','0',250);
    expect(replica.entries.find(e=>e.id===s)).toMatchObject({record:{spatial:old}});
    const spatial={point:point(-7),footprint:null,precision:'SKETCH',horizontalUncertaintyMetres:120,
      evidenceIds:['rockingest:cartography:v1','basis:inferred']};
    await pool.query(`UPDATE climbing.records SET state=jsonb_set(jsonb_set(state,'{record,spatial}',$2),'{corrections,spatial}',$2)
      WHERE id=$1`,[s,spatial]);
    await reconcileOutlines(pool,{force:true});
    expect((await store.record(s,['PUBLIC'])).spatial).toEqual(spatial);
  });
  it('keeps overlapping and disjoint authored outlines on the map and replica, even without positioned rocks',async()=>{
    const root=await create(record('REGION',null)),parent=await create(record('AREA',root));
    const a=await create(record('SECTOR',parent)),b=await create(record('SECTOR',parent));
    await reconcileOutlines(pool);
    const multi={type:'MultiPolygon',coordinates:[polygon.coordinates,[[[10,40],[11,40],[11,41],[10,40]]]]};
    for(const id of [root,parent,a,b]){
      const spatial={point:null,footprint:id===b?polygon:multi,precision:'SKETCH',horizontalUncertaintyMetres:170,
        evidenceIds:['rockingest:cartography:v1','basis:inferred']};
      await pool.query(`UPDATE climbing.records SET state=jsonb_set(jsonb_set(state,'{record,spatial}',$2),'{corrections,spatial}',$2)
        WHERE id=$1`,[id,spatial]);
    }
    const pass=await reconcileOutlines(pool,{force:true});expect(pass.bumped).toBe(0);
    const replica=await store.replica('rockdev-cache','0',250);
    for(const id of [root,parent,a,b]){
      const r=await store.record(id,scopes);
      expect(r.spatial).toMatchObject({point:{type:'Point'},footprint:id===b?polygon:multi,precision:'SKETCH',horizontalUncertaintyMetres:170});
      expect(replica.entries.find(e=>e.id===id)).toMatchObject({record:{spatial:r.spatial}});
    }
  });
  it('a deliberate unknown suppresses a descendant anchor with no influence from sibling estimates',async()=>{
    const s=record('SECTOR',area);s.spatial.evidenceIds=['rockingest:cartography:v1','basis:unknown'];
    await create(s);const rough=boulder(s.id,179.985);rough.spatial.horizontalUncertaintyMetres=1000;await create(rough);
    const neighbour=await create(record('SECTOR',area));await create(boulder(neighbour,-179.985));
    expect((await store.record(s.id,scopes)).spatial).toEqual(s.spatial);
    const shown=(await store.record(rough.id,scopes)).spatial;
    expect(shown).toMatchObject({point:rough.spatial.point,footprint:null,horizontalUncertaintyMetres:1000});
    expect(shown).toEqual((await pool.query("SELECT state#>'{record,spatial}' s FROM climbing.records WHERE id=$1",[rough.id])).rows[0].s);
    expect((await store.record(neighbour,scopes)).spatial).toMatchObject({point:point(-179.985),footprint:null});
  });
});
