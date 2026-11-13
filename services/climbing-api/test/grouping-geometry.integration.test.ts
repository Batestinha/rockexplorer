import {afterAll,beforeAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../dist/climbing/model.js';
import {PostgisGroupingGeometry} from '../src/grouping-geometry.js';
import {ClimbingStore} from '../src/store.js';
import {learningSupport} from '../../../dist/climbing/learning.js';
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
const suite=connectionString?describe:describe.skip;
suite('owner grouping geography',()=>{
  let pool:pg.Pool,geometry:PostgisGroupingGeometry;
  const record=(id:string,longitude:number,latitude=40):ClimbingRecord=>ClimbingRecordSchema.parse({
    id,revision:1,kind:'BOULDER',name:id,description:'',parentId:'sector',visibility:'PUBLIC',stage:'SCOUTED',generated:false,
    spatial:{point:{type:'Point',coordinates:[longitude,latitude]},footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:100,evidenceIds:[]},
    sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  beforeAll(async()=>{
    const url=new URL(connectionString!);if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('An isolated climbing_test database is required');
    pool=new pg.Pool({connectionString,max:1});await pool.query('SELECT postgis_version()');geometry=new PostgisGroupingGeometry(pool);
  });
  afterAll(async()=>{await pool?.end();});
  it('uses WGS84 distances at ordinary coordinates and across the date line',async()=>{
    const rows=[record('a',-8),record('b',-7.9998),record('far',-7.9)];
    const edges=await geometry.edges(rows,50);expect(edges).toHaveLength(1);expect(edges[0]).toMatchObject({a:'a',b:'b'});
    expect(edges[0]!.metres).toBeGreaterThan(17);expect(edges[0]!.metres).toBeLessThan(18);
    const dateline=await geometry.edges([record('east',179.9999,0),record('west',-179.9999,0)],50);
    expect(dateline).toHaveLength(1);expect(dateline[0]!.metres).toBeGreaterThan(22);expect(dateline[0]!.metres).toBeLessThan(23);
    // Geometry is independent of access. The grouping planner checks whether
    // each candidate membership preserves the child's existing audience.
    expect(await geometry.edges([rows[0]!,{...rows[1]!,visibility:'PUBLIC'}],50)).toEqual(edges);
    const boundary=(await geometry.envelopes([{id:'date-line',members:[record('east',179.9999,0),record('west',-179.9999,0)]}],'SECTOR')).get('date-line')!;
    expect(Math.abs(boundary.point.coordinates[0])).toBeGreaterThan(179.99);
    expect((await pool.query('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) area',[JSON.stringify(boundary.footprint)])).rows[0].area).toBeLessThan(10_000);
  });
  it('keeps display boundaries reproducible and usable as the next grouping level',async()=>{
    const members=[record('a',-8),record('b',-7.9998)],first=await geometry.envelopes([{id:'sector',members}],'SECTOR');
    expect(first.get('sector')!.footprint.coordinates[0]!.length).toBeGreaterThan(4);
    expect(await geometry.envelopes([{id:'sector',members:[...members].reverse()}],'SECTOR')).toEqual(first);
    const sector={...members[0]!,id:'sector',kind:'SECTOR' as const,parentId:null,spatial:{...members[0]!.spatial,...first.get('sector')!}};
    const area=await geometry.envelopes([{id:'area',members:[sector]}],'AREA');
    expect((await pool.query('SELECT ST_Covers(ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2)) covers',
      [JSON.stringify(area.get('area')!.footprint),JSON.stringify(first.get('sector')!.footprint)])).rows[0].covers).toBe(true);
  });
  it('measures parent outlines across the date line and retains absent coordinates',async()=>{
    const boundary=(await geometry.envelopes([{id:'parent',members:[record('east',179.9999,0),record('west',-179.9999,0)]}],'SECTOR')).get('parent')!;
    const parent={...record('parent',179.9999,0),kind:'SECTOR' as const,spatial:{...record('parent',0).spatial,...boundary}},
      unlocated={...record('unknown',0),spatial:{point:null,footprint:null,precision:'UNKNOWN' as const,horizontalUncertaintyMetres:null,evidenceIds:[]}};
    const measured=await geometry.parentMeasurements([parent,unlocated],{type:'Point',coordinates:[180,0]});
    expect(measured).toEqual([{id:'parent',covers:true,distanceMetres:0},{id:'unknown',covers:false,distanceMetres:null}]);
    const far=await geometry.parentMeasurements([parent],{type:'Point',coordinates:[0,0]});
    expect(far[0]!.covers).toBe(false);expect(far[0]!.distanceMetres).toBeGreaterThan(19_000_000);
  });
  it('commits positioning and all generated parents atomically, with one replayable receipt',async()=>{
    const database='grouping_test_'+randomUUID().replaceAll('-',''),url=new URL(connectionString!);url.pathname='/'+database;
    await pool.query(`CREATE DATABASE ${database}`);const isolated=new pg.Pool({connectionString:url.href,max:2});
    try{
      await isolated.query('CREATE EXTENSION postgis');
      for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql','012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql'])
        await isolated.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
      const policy={schemaVersion:1,revision:1,distances:{sectorMetres:50,areaMetres:500,regionMetres:5000},updatedAt:new Date().toISOString(),updatedBy:null};
      await isolated.query('INSERT INTO climbing.grouping_policy_revisions(revision,policy,actor,mutation_id) VALUES(1,$1,$2,$3)',
        [JSON.stringify(policy),'synthetic-policy',randomUUID()]);
      const store=new ClimbingStore(isolated),actor={id:'synthetic-editor',decisionId:'synthetic-decision',scope:['PRIVATE'] as const};
      const id=randomUUID(),unlocated={...record(id,-8),parentId:null,spatial:{...record(id,-8).spatial,point:null}};
      const rejected=randomUUID();await expect(store.create(actor,rejected,unlocated)).rejects.toThrow(/select a sector/u);
      expect((await isolated.query('SELECT count(*)::int n FROM climbing.records')).rows[0].n).toBe(0);
      expect((await isolated.query('SELECT count(*)::int n FROM climbing.mutations WHERE mutation_id=$1',[rejected])).rows[0].n).toBe(0);
      const positioned=await store.create(actor,randomUUID(),{...unlocated,spatial:record(id,-8).spatial});
      expect(positioned.record.parentId).not.toBeNull();
      const mutation={mutationId:randomUUID(),expectedRevision:1,observation:{origin:'FIELD' as const,presence:'PRESENT' as const,
        position:{type:'Point' as const,coordinates:[-8,40] as [number,number]},horizontalUncertaintyMetres:100,containingArea:null,
        observedAt:new Date().toISOString(),stage:'DEVELOPMENT_ADVANCED' as const}};
      const result=await store.observe(actor,id,mutation),replay=await store.observe(actor,id,mutation);
      expect(replay).toEqual({...result,replayed:true});expect(result.record.parentId).not.toBeNull();
      const rows=(await isolated.query('SELECT state FROM climbing.records ORDER BY id')).rows;
      expect(rows).toHaveLength(4);expect(rows.filter(row=>row.state.generatedByOwner)).toHaveLength(3);
      expect((await isolated.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[mutation.mutationId])).rows[0].n).toBe(1);
      const before=(await isolated.query('SELECT max(sequence)::text sequence FROM climbing.changes')).rows[0].sequence;
      await expect(store.observe(actor,id,{...mutation,mutationId:randomUUID()})).rejects.toMatchObject({code:'REVISION_CONFLICT'});
      expect((await isolated.query('SELECT max(sequence)::text sequence FROM climbing.changes')).rows[0].sequence).toBe(before);
      const second=randomUUID(),create={mutationId:randomUUID(),commands:[{operation:'CREATE_PLACE' as const,id:second,kind:'BOULDER' as const,
        name:'Second physical place',description:'Retained note',parentId:null,expectedParentRevision:null,
        position:{type:'Point' as const,coordinates:[-7.9998,40] as [number,number]},horizontalUncertaintyMetres:100,
        method:'GPS' as const,observedAt:null,radiusMetres:null}]};
      const made=await store.batch(actor,create);
      expect(made.records[0]!.parentId).toBe(result.record.parentId);
      expect(await store.batch(actor,create)).toEqual({...made,replayed:true});
      const advanced=await store.batch(actor,{mutationId:randomUUID(),commands:[{operation:'STAGE',id:second,expectedRevision:1,
        stage:'DEVELOPMENT_ADVANCED',observedAt:null}]});
      expect(learningSupport(advanced.records[0]!)).toMatchObject({object:{eligible:false},area:{eligible:true,region:{radiusMetres:100}}});
      const countsBefore=(await isolated.query('SELECT count(*)::int n FROM climbing.changes')).rows[0].n;
      const preview=await store.previewGrouping(actor,{expectedRevision:1,distances:{sectorMetres:5,areaMetres:500,regionMetres:5000}});
      expect(preview.changes.SECTOR.created).toBe(1);
      expect((await isolated.query('SELECT count(*)::int n FROM climbing.changes')).rows[0].n).toBe(countsBefore);
      const apply={mutationId:randomUUID(),expectedRevision:preview.expectedRevision,stateSha256:preview.stateSha256,distances:preview.distances};
      const split=await store.applyGrouping(actor,apply);expect(split.changes).toEqual(preview.changes);
      expect(await store.applyGrouping(actor,apply)).toEqual(split);
      const splitParents=[(await store.record(id,['PRIVATE'])).parentId!, (await store.record(second,['PRIVATE'])).parentId!];
      expect(new Set(splitParents).size).toBe(2);
      const stale=await store.previewGrouping(actor,{expectedRevision:2,distances:policy.distances});
      const current=await store.record(id,['PRIVATE']);await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:current.revision,patch:{name:'New name'},reset:[]});
      await expect(store.applyGrouping(actor,{mutationId:randomUUID(),expectedRevision:2,stateSha256:stale.stateSha256,distances:stale.distances}))
        .rejects.toMatchObject({code:'REVISION_CONFLICT'});
      const merge=await store.previewGrouping(actor,{expectedRevision:2,distances:policy.distances});
      await store.applyGrouping(actor,{mutationId:randomUUID(),expectedRevision:2,stateSha256:merge.stateSha256,distances:merge.distances});
      const surviving=(await store.record(id,['PRIVATE'])).parentId!;
      for(const old of splitParents)expect((await store.record(old,['PRIVATE'])).id).toBe(surviving);
      const request=(await isolated.query('SELECT request FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,create.mutationId])).rows[0].request;
      expect(request).toEqual(create);
    }finally{await isolated.end();await pool.query(`DROP DATABASE ${database}`);}
  });
});
