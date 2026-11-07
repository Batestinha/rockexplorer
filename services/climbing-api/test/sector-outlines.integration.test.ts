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
    url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    store=new ClimbingStore(pool);await create(record('REGION',null,region));await create(record('AREA',region,area));
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('expands a retained source outline for approximate members, without exposing hidden positions or inventing unlocated ones',async()=>{
    const area=await create(record('AREA',region));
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
  it('invalidates both parent outlines when moving a member and their area and region',async()=>{
    const area=await create(record('AREA',region));
    const first=await create(record('SECTOR',area)),second=await create(record('SECTOR',area));
    const member=boulder(first,-8);await create(member);
    expect(await covers((await store.record(first,scopes)).spatial.footprint,member.spatial.point)).toBe(true);
    const previous=(await pool.query('SELECT max(sequence)::text n FROM climbing.changes')).rows[0].n;
    const firstRevision=(await store.record(first,scopes)).revision,secondRevision=(await store.record(second,scopes)).revision;
    await store.edit(actor,member.id,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{parentId:second,spatial:{...member.spatial,point:point(-7.99)}}});
    const next=await store.replica('rockdev-cache',previous,250);
    expect(next.entries.map(r=>r.id)).toEqual(expect.arrayContaining([first,second,member.id,area,region]));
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
  it('does not expose a cached automatic footprint or pin derived from hidden members',async()=>{
    const a=await create(record('AREA',region)),s=record('SECTOR',a);
    s.generated=true;s.grouping={membership:'AUTOMATIC',nameComponents:[]};
    s.spatial={...s.spatial,point:point(-20),footprint:{type:'Polygon',coordinates:[[[-20.01,39.99],[-19.99,39.99],[-19.99,40.01],[-20.01,40.01],[-20.01,39.99]]]}};
    await create(s);await create(boulder(s.id,-20,'PRIVATE'));
    expect((await store.record(s.id,['PUBLIC'])).spatial).toMatchObject({point:null,footprint:null});
    await create(boulder(s.id,-21));
    const visible=await store.record(s.id,['PUBLIC']);
    expect(await covers(visible.spatial.footprint,point(-21))).toBe(true);
    expect(await covers(visible.spatial.footprint,point(-20))).toBe(false);
    expect(visible.spatial.point!.coordinates[0]).toBeCloseTo(-21,4);
    expect(await covers((await store.record(s.id,scopes)).spatial.footprint,point(-20))).toBe(true);
  });
  it('preserves sufficient authored boundaries and handles single points and date-line crossing',async()=>{
    const area=await create(record('AREA',region));
    const outline={...polygon,coordinates:polygon.coordinates.map(ring=>ring.map(([x,y])=>[x!-27,y!]))};
    const sector=record('SECTOR',area);sector.spatial={...sector.spatial,footprint:outline};await create(sector);await create(boulder(sector.id,-35));
    expect((await store.record(sector.id,scopes)).spatial.footprint).toEqual(outline);
    const date=await create(record('SECTOR',area));await create(boulder(date,179.9999,'PUBLIC',0));await create(boulder(date,-179.9999,'PUBLIC',0));
    const shape=(await store.record(date,scopes)).spatial.footprint;
    for(const x of [179.9999,-179.9999])expect(await covers(shape,point(x,0),true)).toBe(true);
    expect(Number((await pool.query('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) area',[JSON.stringify(shape)])).rows[0].area)).toBeLessThan(10000);
  });
  it('gives overlapping siblings their own member cells, including coincident approximate positions',async()=>{
    const area=await create(record('AREA',region));
    const sectors=await Promise.all([1,2,3].map(async()=>create(record('SECTOR',area))));
    const positions=[[-8.0002,-7.9998],[-8],[-8]];
    for(let i=0;i<sectors.length;i++)for(const x of positions[i]!)await create(boulder(sectors[i]!,x));
    const rows=await Promise.all(sectors.map(id=>store.record(id,scopes)));
    for(let i=0;i<rows.length;i++){
      for(const x of positions[i]!)expect(await covers(rows[i]!.spatial.footprint,point(x))).toBe(true);
      for(let j=i+1;j<rows.length;j++)expect(Number((await pool.query(`SELECT ST_Area(ST_Intersection(
        ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2))) area`,[JSON.stringify(rows[i]!.spatial.footprint),JSON.stringify(rows[j]!.spatial.footprint)])).rows[0].area)).toBeLessThan(1e-20);
    }
    const all=await store.explorer(scopes);
    for(const r of rows)expect(all.item(r.id)?.extent).toEqual(r.spatial.footprint);
    // A narrow read resolves the same complete sibling neighbourhood.
    expect((await store.record(sectors[0]!,scopes)).spatial).toEqual(rows[0]!.spatial);
  });
  it('keeps sectors of different areas off each other\'s ground and inside their own area',async()=>{
    const areas=await Promise.all([1,2].map(async()=>create(record('AREA',region))));
    const sectors=await Promise.all(areas.map(async a=>create(record('SECTOR',a))));
    // Two guides placed their sectors on the same ground: interleaved boulders along one line.
    const positions=[[-8.0004,-8.0002,-8.0000],[-8.0003,-8.0001,-7.9999]];
    for(let i=0;i<sectors.length;i++)for(const x of positions[i]!)await create(boulder(sectors[i]!,x,'PUBLIC',40+i*0.00005));
    const rows=await Promise.all(sectors.map(id=>store.record(id,scopes))),parents=await Promise.all(areas.map(id=>store.record(id,scopes)));
    for(let i=0;i<rows.length;i++){
      for(const x of positions[i]!)expect(await covers(rows[i]!.spatial.footprint,point(x,40+i*0.00005))).toBe(true);
      expect(await covers(parents[i]!.spatial.footprint,rows[i]!.spatial.footprint)).toBe(true);
    }
    const overlap=Number((await pool.query(`SELECT ST_Area(ST_Intersection(ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2))) area`,
      [JSON.stringify(rows[0]!.spatial.footprint),JSON.stringify(rows[1]!.spatial.footprint)])).rows[0].area);
    expect(overlap).toBeLessThan(1e-20);
    const areaOverlap=Number((await pool.query(`SELECT ST_Area(ST_Intersection(ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2))) area`,
      [JSON.stringify(parents[0]!.spatial.footprint),JSON.stringify(parents[1]!.spatial.footprint)])).rows[0].area);
    expect(areaOverlap).toBeLessThan(1e-20);
  });
  it('adjusts area and region siblings and retains saved pin coordinates',async()=>{
    const roots=[await create(record('REGION',null)),await create(record('REGION',null))],areas:string[]=[],points:unknown[]=[];
    for(let i=0;i<roots.length;i++){
      const a=record('AREA',roots[i]!);a.spatial={...a.spatial,point:point(-7.9)};await create(a);areas.push(a.id);
      const s=await create(record('SECTOR',a.id)),b=boulder(s,-7.8+i*0.0001);points.push(b.spatial.point);await create(b);
    }
    const rootRecords=await Promise.all(roots.map(id=>store.record(id,scopes)));
    for(let i=0;i<roots.length;i++){
      expect(await covers(rootRecords[i]!.spatial.footprint,points[i])).toBe(true);
      expect((await store.record(areas[i]!,scopes)).spatial.point).toEqual(point(-7.9));
    }
    expect(Number((await pool.query(`SELECT ST_Area(ST_Intersection(ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2))) area`,
      rootRecords.map(r=>JSON.stringify(r.spatial.footprint)))).rows[0].area)).toBeLessThan(1e-20);
  });
  it('contains complete child polygons recursively when the source parent outline is far too small',async()=>{
    const box=(x:number,y:number,size:number)=>({type:'Polygon' as const,coordinates:[[[x-size,y-size],[x+size,y-size],
      [x+size,y+size],[x-size,y+size],[x-size,y-size]]]});
    const ids:string[]=[],root=record('REGION',null);root.spatial={...root.spatial,footprint:box(-1,50,0.0001)};await create(root);ids.push(root.id);
    for(let i=0;i<2;i++){
      const a=record('AREA',root.id);a.spatial={...a.spatial,footprint:box(-1+i*0.001,50,0.0001)};await create(a);ids.push(a.id);
      const s=record('SECTOR',a.id);s.spatial={...s.spatial,footprint:box(-1+i*0.001,50,0.003)};await create(s);ids.push(s.id);
      for(const offset of [-0.002,0,0.002])await create(boulder(s.id,-1+i*0.001, 'PUBLIC',50+offset));
    }
    const all=(await store.page(scopes,'',1000)).records,byId=new Map(all.map(r=>[r.id,r]));
    for(const id of ids){const child=byId.get(id)!,parent=child.parentId?byId.get(child.parentId):undefined;
      if(parent)expect(await covers(parent.spatial.footprint,child.spatial.footprint)).toBe(true);
      for(const other of all)if(other.id!==id&&other.kind===child.kind&&other.parentId===child.parentId&&other.spatial.footprint)
        expect(Number((await pool.query(`SELECT ST_Area(ST_Intersection(ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2))) area`,
          [JSON.stringify(child.spatial.footprint),JSON.stringify(other.spatial.footprint)])).rows[0].area)).toBeLessThan(1e-20);
    }
    for(const member of all.filter(r=>r.parentId&&ids.includes(r.parentId)&&r.kind==='BOULDER'))
      expect(await covers(byId.get(member.parentId!)!.spatial.footprint,member.spatial.point)).toBe(true);
    expect((await pool.query('SELECT state#>\'{record,spatial,footprint}\' shape FROM climbing.records WHERE id=$1',[root.id])).rows[0].shape)
      .toEqual(box(-1,50,0.0001));
  });
  it('refreshes existing caches once through the audited change feed while retaining all evidence',async()=>{
    const before=(await pool.query("SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}' IN('SECTOR','AREA','REGION') ORDER BY id")).rows;
    const mutation=randomUUID(),first=await refreshSectorOutlines(pool,mutation),again=await refreshSectorOutlines(pool,mutation);
    expect(first.containers).toBe(before.length);expect(again).toEqual({...first,replayed:true});
    const after=(await pool.query("SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}' IN('SECTOR','AREA','REGION') ORDER BY id")).rows;
    after.forEach((row,i)=>expect(row.state).toEqual({...before[i].state,record:{...before[i].state.record,revision:before[i].state.record.revision+1}}));
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[mutation])).rows[0].n).toBe(before.length);
  });
});
