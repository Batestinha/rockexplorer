import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {refreshSectorOutlines} from '../src/refresh-sector-outlines.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('sector outlines contain their current authorized boulders',()=>{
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
      precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:250}};
  };
  const covers=async(footprint:unknown,p:unknown,shift=false)=>Boolean((await pool.query(
    `SELECT ST_Covers(${shift?'ST_ShiftLongitude(ST_GeomFromGeoJSON($1))':'ST_GeomFromGeoJSON($1)'},
      ${shift?'ST_ShiftLongitude(ST_GeomFromGeoJSON($2))':'ST_GeomFromGeoJSON($2)'}) covers`,[JSON.stringify(footprint),JSON.stringify(p)])).rows[0].covers);
  beforeAll(async()=>{
    const url=new URL(connectionString!);if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated test database required');
    admin=new pg.Pool({connectionString});database='outlines_test_'+randomUUID().replaceAll('-','');await admin.query(`CREATE DATABASE ${database}`);
    url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href});await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    store=new ClimbingStore(pool);await create(record('REGION',null,region));await create(record('AREA',region,area));
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('expands a retained source outline for approximate members, without exposing hidden positions or inventing unlocated ones',async()=>{
    const sector=record('SECTOR',area);sector.spatial={...sector.spatial,point:point(-8),footprint:polygon};
    const {id,revision:_,...fields}=sector;
    await store.contribution(actor,randomUUID(),id,{key:'synthetic-guidebook',revision:1,withdrawn:false,fields,claimIds:[]});
    const near=boulder(id,-8),outside=boulder(id,-7.995),unknown=boulder(id,null);
    await create(near);await create(outside);await create(unknown);
    const before=await store.record(id,['PUBLIC']);await create(boulder(id,-7.95,'PRIVATE'));
    const publicRecord=await store.record(id,['PUBLIC']),privateRecord=await store.record(id,scopes);
    expect(publicRecord.spatial).toEqual(before.spatial);
    expect(await covers(publicRecord.spatial.footprint,outside.spatial.point)).toBe(true);
    expect(await covers(publicRecord.spatial.footprint,point(-7.95))).toBe(false);
    expect(await covers(privateRecord.spatial.footprint,point(-7.95))).toBe(true);
    const retained=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[outside.id])).rows[0].state.record.spatial;
    expect((await store.record(outside.id,scopes)).spatial).toEqual(retained);
    expect(retained).toMatchObject({point:outside.spatial.point,precision:'APPROXIMATE',horizontalUncertaintyMetres:250});
    expect((await store.record(unknown.id,scopes)).spatial.point).toBeNull();
    expect((await store.explorer(['PUBLIC'])).item(id)?.extent).toEqual(publicRecord.spatial.footprint);
    expect((await store.page(['PUBLIC'],'',250)).records.find(r=>r.id===id)?.spatial).toEqual(publicRecord.spatial);
    const replica=await store.replica('rockdev-cache','0',250);
    expect(replica.entries.find(r=>r.id===id)).toMatchObject({record:{spatial:privateRecord.spatial}});
    const raw=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[id])).rows[0].state;
    expect(raw.record.spatial.footprint).toEqual(polygon);expect(raw.contributions[0].fields.spatial.footprint).toEqual(polygon);
  });
  it('invalidates both parent outlines when moving a member and includes nested-sector members',async()=>{
    const first=await create(record('SECTOR',area)),second=await create(record('SECTOR',area));
    const nested=await create(record('SECTOR',first)),member=boulder(nested,-8);await create(member);
    expect(await covers((await store.record(first,scopes)).spatial.footprint,member.spatial.point)).toBe(true);
    const previous=(await pool.query('SELECT max(sequence)::text n FROM climbing.changes')).rows[0].n;
    const firstRevision=(await store.record(first,scopes)).revision,secondRevision=(await store.record(second,scopes)).revision;
    await store.edit(actor,member.id,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{parentId:second,spatial:{...member.spatial,point:point(-7.99)}}});
    const next=await store.replica('rockdev-cache',previous,250);
    expect(next.entries.map(r=>r.id).sort()).toEqual([first,second,nested,member.id].sort());
    expect((await store.record(first,scopes)).revision).toBe(firstRevision+1);
    expect((await store.record(second,scopes)).revision).toBe(secondRevision+1);
    expect((await store.record(first,scopes)).spatial.footprint).toBeNull();
    expect(await covers((await store.record(second,scopes)).spatial.footprint,point(-7.99))).toBe(true);
    await store.edit(actor,member.id,{mutationId:randomUUID(),expectedRevision:2,reset:[],patch:{spatial:{...member.spatial,point:point(-7.98)}}});
    expect(await covers((await store.record(second,scopes)).spatial.footprint,point(-7.98))).toBe(true);
    await store.edit(actor,member.id,{mutationId:randomUUID(),expectedRevision:3,reset:[],patch:{stage:'ARCHIVED'}});
    expect((await store.record(second,scopes)).spatial.footprint).toBeNull();
    expect(await covers((await store.record(second,scopes,true)).spatial.footprint,point(-7.98))).toBe(true);
  });
  it('preserves sufficient authored boundaries and handles single points and date-line crossing',async()=>{
    const sector=record('SECTOR',area);sector.spatial={...sector.spatial,footprint:polygon};await create(sector);await create(boulder(sector.id,-8));
    expect((await store.record(sector.id,scopes)).spatial.footprint).toEqual(polygon);
    const date=await create(record('SECTOR',area));await create(boulder(date,179.9999,'PUBLIC',0));await create(boulder(date,-179.9999,'PUBLIC',0));
    const shape=(await store.record(date,scopes)).spatial.footprint;
    for(const x of [179.9999,-179.9999])expect(await covers(shape,point(x,0),true)).toBe(true);
    expect(Number((await pool.query('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) area',[JSON.stringify(shape)])).rows[0].area)).toBeLessThan(10000);
  });
  it('refreshes existing caches once through the audited change feed while retaining all evidence',async()=>{
    const before=(await pool.query("SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}'='SECTOR' ORDER BY id")).rows;
    const mutation=randomUUID(),first=await refreshSectorOutlines(pool,mutation),again=await refreshSectorOutlines(pool,mutation);
    expect(first.sectors).toBe(before.length);expect(again).toEqual({...first,replayed:true});
    const after=(await pool.query("SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}'='SECTOR' ORDER BY id")).rows;
    after.forEach((row,i)=>expect(row.state).toEqual({...before[i].state,record:{...before[i].state.record,revision:before[i].state.record.revision+1}}));
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[mutation])).rows[0].n).toBe(before.length);
  });
});
