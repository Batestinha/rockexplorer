import {currentTestSchema} from './test-migrations.js';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {refreshSectorOutlines} from '../src/refresh-sector-outlines.js';
import {reconcileOutlines,containerProjectionScopeKey} from '../src/outline-reconciler.js';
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
      precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:50}};
  };
  const covers=async(footprint:unknown,p:unknown,shift=false)=>Boolean((await pool.query(
    `SELECT ST_Covers(${shift?'ST_ShiftLongitude(ST_GeomFromGeoJSON($1))':'ST_GeomFromGeoJSON($1)'},
      ${shift?'ST_ShiftLongitude(ST_GeomFromGeoJSON($2))':'ST_GeomFromGeoJSON($2)'}) covers`,[JSON.stringify(footprint),JSON.stringify(p)])).rows[0].covers);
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
      for(const r of records){expect(r.spatial.point).not.toBeNull();expect(r.spatial.footprint).not.toBeNull();}
      expect(await covers(records[0]!.spatial.footprint,records[1]!.spatial.footprint)).toBe(true);
      expect(await covers(records[1]!.spatial.footprint,records[2]!.spatial.footprint)).toBe(true);
      return records;
    };
    const before=await assertBranch();expect(await covers(before[2]!.spatial.footprint,cliff.spatial.point)).toBe(true);
    expect((await store.record(cliff.id,scopes)).spatial).toEqual(cliff.spatial);
    await reconcileOutlines(pool);
    const moved={...cliff.spatial,point:point(-9.49,38.793)};
    await store.edit(actor,cliff.id,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{spatial:moved}});
    expect((await reconcileOutlines(pool)).bumped).toBeGreaterThanOrEqual(3);
    const after=await assertBranch();after.forEach((r,i)=>expect(r.spatial).not.toEqual(before[i]!.spatial));
    expect(await covers(after[2]!.spatial.footprint,moved.point)).toBe(true);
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
  it('expands a retained source outline for approximate members, sharing every position while retaining unknown locations',async()=>{
    const area=await create(record('AREA',region));
    const sector=record('SECTOR',area);sector.spatial={...sector.spatial,point:point(-8),footprint:polygon};
    const {id,revision:_,...fields}=sector;
    await store.contribution(actor,randomUUID(),id,{key:'synthetic-guidebook',revision:1,withdrawn:false,fields,claimIds:[]});
    const near=boulder(id,-8),outside=boulder(id,-7.995),unknown=boulder(id,null);
    await create(near);await create(outside);await create(unknown);
    const before=await store.record(id,['PUBLIC']);await create(boulder(id,-7.95));
    const publicRecord=await store.record(id,['PUBLIC']),privateRecord=await store.record(id,scopes);
    expect(publicRecord.spatial).not.toEqual(before.spatial);
    expect(publicRecord.spatial).toEqual(privateRecord.spatial);
    expect(await covers(publicRecord.spatial.footprint,outside.spatial.point)).toBe(true);
    expect(await covers(publicRecord.spatial.footprint,point(-7.95))).toBe(true);
    expect(await covers(privateRecord.spatial.footprint,point(-7.95))).toBe(true);
    const retained=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[outside.id])).rows[0].state.record.spatial;
    expect((await store.record(outside.id,scopes)).spatial).toEqual(retained);
    expect(retained).toMatchObject({point:outside.spatial.point,precision:'APPROXIMATE',horizontalUncertaintyMetres:50});
    expect((await store.record(unknown.id,scopes)).spatial.point).toBeNull();
    expect((await store.explorer(['PUBLIC'])).item(id)?.extent).toEqual(publicRecord.spatial.footprint);
    expect((await store.page(['PUBLIC'],'',250)).records.find(r=>r.id===id)?.spatial).toEqual(publicRecord.spatial);
    const replica=await store.replica('rockdev-cache','0',250);
    expect(replica.entries.find(r=>r.id===id)).toMatchObject({record:{spatial:privateRecord.spatial}});
    const raw=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[id])).rows[0].state;
    expect(raw.record.spatial.footprint).toEqual(polygon);expect(raw.contributions[0].fields.spatial.footprint).toEqual(polygon);
  });
  it('invalidates both parent outlines when moving a member and their area and region, once reconciled',async()=>{
    const area=await create(record('AREA',region));
    const first=await create(record('SECTOR',area)),second=await create(record('SECTOR',area));
    const member=boulder(first,-8);await create(member);
    expect(await covers((await store.record(first,scopes)).spatial.footprint,member.spatial.point)).toBe(true);
    // Seeds the published shapes on first use, otherwise publishes what earlier cases moved.
    await reconcileOutlines(pool);
    const previous=(await pool.query('SELECT max(sequence)::text n FROM climbing.changes')).rows[0].n;
    const firstRevision=(await store.record(first,scopes)).revision,secondRevision=(await store.record(second,scopes)).revision;
    await store.edit(actor,member.id,{mutationId:randomUUID(),expectedRevision:1,reset:[],patch:{parentId:second,spatial:{...member.spatial,point:point(-7.99)}}});
    expect((await store.replica('rockdev-cache',previous,250)).entries.map(r=>r.id)).not.toContain(second);
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'reconciled',marks:1});
    // The region already spans this ground (earlier cases' boulders), so only the places whose shape moved follow.
    const next=await store.replica('rockdev-cache',previous,250);
    expect(next.entries.map(r=>r.id)).toEqual(expect.arrayContaining([first,second,member.id,area]));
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
  it('shows the same generated outline and pin in both application scopes',async()=>{
    const a=await create(record('AREA',region)),s=record('SECTOR',a);
    s.generated=true;s.grouping={membership:'AUTOMATIC',nameComponents:[]};
    s.spatial={...s.spatial,point:point(-20),footprint:{type:'Polygon',coordinates:[[[-20.01,39.99],[-19.99,39.99],[-19.99,40.01],[-20.01,40.01],[-20.01,39.99]]]}};
    await create(s);await create(boulder(s.id,-20));
    expect(await covers((await store.record(s.id,['PUBLIC'])).spatial.footprint,point(-20))).toBe(true);
    await create(boulder(s.id,-20.001));
    const visible=await store.record(s.id,['PUBLIC']);
    expect(await covers(visible.spatial.footprint,point(-20.001))).toBe(true);
    expect(await covers(visible.spatial.footprint,point(-20))).toBe(true);
    expect(visible.spatial).toEqual((await store.record(s.id,scopes)).spatial);
    expect(await covers((await store.record(s.id,scopes)).spatial.footprint,point(-20))).toBe(true);
  });
  it('derives a single-point outline instead of a stored polygon and handles date-line crossing',async()=>{
    const area=await create(record('AREA',region));
    const outline={...polygon,coordinates:polygon.coordinates.map(ring=>ring.map(([x,y])=>[x!-27,y!]))};
    const sector=record('SECTOR',area);sector.spatial={...sector.spatial,footprint:outline};await create(sector);await create(boulder(sector.id,-35));
    expect((await store.record(sector.id,scopes)).spatial.footprint).not.toEqual(outline);
    const dateRegion=await create(record('REGION',null)),dateArea=await create(record('AREA',dateRegion));
    const date=await create(record('SECTOR',dateArea));await create(boulder(date,179.9999,'PUBLIC',0));await create(boulder(date,-179.9999,'PUBLIC',0));
    const shape=(await store.record(date,scopes)).spatial.footprint;
    for(const x of [179.9999,-179.9999])expect(await covers(shape,point(x,0),true)).toBe(true);
    expect(Number((await pool.query('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) area',[JSON.stringify(shape)])).rows[0].area)).toBeLessThan(10000);
    const parent=(await store.record(dateArea,scopes)).spatial.footprint,root=(await store.record(dateRegion,scopes)).spatial.footprint;
    expect(await covers(parent,shape,true)).toBe(true);expect(await covers(root,parent,true)).toBe(true);
  });
  it('gives overlapping siblings their own member cells, including coincident approximate positions',async()=>{
    const area=await create(record('AREA',region));
    const sectors=await Promise.all([1,2,3].map(async()=>create(record('SECTOR',area))));
    // Their ground overlaps; two share one approximate coordinate. (Kept clear of the other fixtures' ground.)
    const positions=[[-9.0004,-9.0002],[-9],[-9]];
    for(let i=0;i<sectors.length;i++)for(const x of positions[i]!)await create(boulder(sectors[i]!,x));
    const rows=await Promise.all(sectors.map(id=>store.record(id,scopes)));
    for(let i=0;i<rows.length;i++){
      expect(rows[i]!.spatial.footprint?.type).toBe('Polygon');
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
    const positions=[[-8.5004,-8.5002,-8.5000],[-8.5003,-8.5001,-8.4999]];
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
  it('adjusts area and region siblings and derives pins from the child geometry',async()=>{
    const roots=[await create(record('REGION',null)),await create(record('REGION',null))],areas:string[]=[],points:unknown[]=[];
    for(let i=0;i<roots.length;i++){
      const a=record('AREA',roots[i]!);a.spatial={...a.spatial,point:point(-7.9)};await create(a);areas.push(a.id);
      const s=await create(record('SECTOR',a.id)),b=boulder(s,-7.8+i*0.0001);points.push(b.spatial.point);await create(b);
    }
    const rootRecords=await Promise.all(roots.map(id=>store.record(id,scopes)));
    for(let i=0;i<roots.length;i++){
      expect(await covers(rootRecords[i]!.spatial.footprint,points[i])).toBe(true);
      const parent=await store.record(areas[i]!,scopes);
      expect(parent.spatial.point).not.toEqual(point(-7.9));expect(await covers(parent.spatial.footprint,parent.spatial.point)).toBe(true);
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
  const precise=(parent:string,x:number,y:number)=>{const r=record('BOULDER',parent);
    return {...r,spatial:{...r.spatial,point:point(x,y),precision:'PRECISE' as const,horizontalUncertaintyMetres:10}};};
  const imported=async(parent:string,footprint:unknown=null)=>{const sector=record('SECTOR',parent);
    sector.spatial={...sector.spatial,footprint:footprint as ClimbingRecord['spatial']['footprint']};const {id,revision:_,...fields}=sector;
    await store.contribution(actor,randomUUID(),id,{key:'synthetic-guidebook-'+id,revision:1,withdrawn:false,fields:{...fields,sources:[{sourceId:randomUUID(),subjectId:randomUUID()}]},claimIds:[]});
    return id;};
  const metric=async(sql:string,...shapes:unknown[])=>Number((await pool.query(sql,shapes.map(shape=>JSON.stringify(shape)))).rows[0].value);
  const pieces=(shape:unknown)=>metric('SELECT ST_NumGeometries(ST_GeomFromGeoJSON($1)) value',shape);
  const squareMetres=(shape:unknown)=>metric('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) value',shape);
  it('shapes an imported sector by its boulders, as their hull with the sector margin, not by a stored polygon',async()=>{
    const area=await create(record('AREA',region)),y=41;
    const stated=await imported(area,{type:'Polygon',coordinates:[[[-5.01,y-0.01],[-4.99,y-0.01],[-4.99,y+0.01],[-5.01,y+0.01],[-5.01,y-0.01]]]});
    // An L of boulders 10 m apart: two arms of 200 m.
    const step=10/(111_320*Math.cos(y*Math.PI/180)),lat=10/110_540,spots:[number,number][]=[];
    for(let i=0;i<=20;i++)spots.push([-5+i*step,y]);for(let i=1;i<=20;i++)spots.push([-5,y+i*lat]);
    for(const [x,yy] of spots)await create(precise(stated,x,yy));
    const footprint=(await store.record(stated,scopes)).spatial.footprint;
    for(const [x,yy] of spots)expect(await covers(footprint,point(x,yy))).toBe(true);
    expect(await pieces(footprint)).toBe(1);
    // The stated polygon is about 4.9 km². Drawn like an area: the L's hull (20 000 m²) with a 15 m margin, about 31 000 m².
    const size=await squareMetres(footprint);expect(size).toBeGreaterThan(28_000);expect(size).toBeLessThan(34_000);
  });
  it('draws a sector\'s far rough boulders provisionally near its anchor, in their arrangement and inside it',async()=>{
    const area=await create(record('AREA',region)),y=42,own=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),dy=(metres:number)=>metres/110_540;
    for(let i=0;i<5;i++)await create(precise(own,-6+dx(i*10),y));
    // A sketch calibration gone wrong puts two boulders kilometres out, one east and one north of the sector.
    const east=record('BOULDER',own),north=record('BOULDER',own);
    await create({...east,spatial:{...east.spatial,point:point(-6+dx(3000),y),precision:'SKETCH' as const,horizontalUncertaintyMetres:3000}});
    await create({...north,spatial:{...north.spatial,point:point(-6+dx(20),y+dy(2000)),precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:900}});
    const sector=await store.record(own,scopes),[e,n]=await Promise.all([east.id,north.id].map(id=>store.record(id,scopes)));
    const middle=point(-6+dx(20),y),away=(p:unknown)=>metric('SELECT ST_Distance(ST_GeomFromGeoJSON($1)::geography,ST_GeomFromGeoJSON($2)::geography) value',p,middle);
    // Within the anchor's spread (20 m) and the provisional reach, marked as a sketch placement, still on the map.
    for(const b of [e,n]){expect(b.spatial.point).not.toBeNull();expect(await away(b.spatial.point)).toBeLessThanOrEqual(81);
      expect(b.spatial.precision).toBe('SKETCH');expect(await covers(sector.spatial.footprint,b.spatial.point)).toBe(true);}
    // The sketch's arrangement survives: east stays east, north stays north.
    expect(e.spatial.point!.coordinates[0]).toBeGreaterThan(-6+dx(40));expect(n.spatial.point!.coordinates[1]).toBeGreaterThan(y+dy(10));
    expect(await pieces(sector.spatial.footprint)).toBe(1);
    for(let i=0;i<5;i++)expect(await covers(sector.spatial.footprint,point(-6+dx(i*10),y))).toBe(true);
    // The evidence keeps what the reading calculated.
    expect((await pool.query("SELECT state#>'{record,spatial,point}' p FROM climbing.records WHERE id=$1",[east.id])).rows[0].p).toEqual(point(-6+dx(3000),y));
  });
  it('never grows a sector for a very rough boulder, and draws that boulder inside the sector (user 2026-11-10)',async()=>{
    const area=await create(record('AREA',region)),y=47,own=await imported(area),twin=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180));
    // Two sectors with the same five located boulders, 5 km apart; one also holds a sketch point thrown 3 km east (±3 km).
    for(let i=0;i<5;i++){await create(precise(own,13+dx(i*10),y));await create(precise(twin,13+dx(5000+i*10),y));}
    // Imported, as the 374 are: a person's own placement is never a sketch.
    const far=record('BOULDER',own),{id:_farId,revision:_farRevision,...farFields}=far;
    await store.contribution(actor,randomUUID(),far.id,{key:'synthetic-guidebook-'+far.id,revision:1,withdrawn:false,claimIds:[],
      fields:{...farFields,sources:[{sourceId:randomUUID(),subjectId:randomUUID()}],
        spatial:{...far.spatial,point:point(13+dx(3000),y),precision:'SKETCH' as const,horizontalUncertaintyMetres:3000}}});
    const [sector,other,drawn]=await Promise.all([store.record(own,scopes),store.record(twin,scopes),store.record(far.id,scopes)]);
    const area_=(shape:unknown)=>metric('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) value',shape);
    // The outline is the located boulders' ground, padded to the minimum disc (its twin, without very rough boulders,
    // is not padded), and never stretched east towards the rough point.
    const own_=await area_(sector.spatial.footprint),twin_=await area_(other.spatial.footprint);
    expect(own_).toBeGreaterThan(Math.PI*25*25*0.95);expect(own_).toBeLessThan(twin_+Math.PI*25*25);
    expect(await covers(sector.spatial.footprint,point(13+dx(3000),y))).toBe(false);
    expect(await covers(sector.spatial.footprint,point(13+dx(20+60),y))).toBe(false);
    // The very rough boulder is still on the map, inside its sector, east side, and marked as a sketch placement.
    expect(drawn.spatial.precision).toBe('SKETCH');expect(await covers(sector.spatial.footprint,drawn.spatial.point)).toBe(true);
    // East stays east: the sketch put it east of the firm boulders' middle.
    expect(drawn.spatial.point!.coordinates[0]).toBeGreaterThan(13+dx(20));
    expect((await pool.query("SELECT state#>'{record,spatial,point}' p FROM climbing.records WHERE id=$1",[far.id])).rows[0].p).toEqual(point(13+dx(3000),y));
  });
  it('spreads very rough boulders inside a small sector in their sketch arrangement, 5 m apart (user 2026-11-10)',async()=>{
    const y=46,dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),dy=(metres:number)=>metres/110_540;
    const area=await create(record('AREA',region)),own=await imported(area);
    await create(precise(own,25,y));
    // Six very rough boulders a sketch spread 2 km east in a row, west to east.
    const ids:string[]=[];
    for(let i=0;i<6;i++){const b=record('BOULDER',own),{id,revision:_r,...fields}=b;ids.push(id);
      await store.contribution(actor,randomUUID(),id,{key:'synthetic-guidebook-'+id,revision:1,withdrawn:false,claimIds:[],
        fields:{...fields,sources:[{sourceId:randomUUID(),subjectId:randomUUID()}],
          spatial:{...b.spatial,point:point(25+dx(2000+i*200),y+dy(i%2?100:-100)),precision:'SKETCH' as const,horizontalUncertaintyMetres:1500}}});}
    const sector=await store.record(own,scopes),drawn=await Promise.all(ids.map(id=>store.record(id,scopes)));
    // One firm boulder: the minimum disc, not 15 m round it.
    expect(await metric('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) value',sector.spatial.footprint)).toBeGreaterThan(Math.PI*25*25*0.95);
    for(const b of drawn)expect(await covers(sector.spatial.footprint,b.spatial.point)).toBe(true);
    // Apart from each other and from the firm boulder, and still west-to-east as the sketch drew them.
    const all=[point(25,y),...drawn.map(b=>b.spatial.point!)];
    for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++)
      expect(await metric('SELECT ST_Distance(ST_GeomFromGeoJSON($1)::geography,ST_GeomFromGeoJSON($2)::geography) value',all[i],all[j])).toBeGreaterThanOrEqual(4.99);
    const xs=drawn.map(b=>b.spatial.point!.coordinates[0]);
    expect(xs.filter((x,i)=>i>0&&x<xs[i-1]!).length).toBeLessThanOrEqual(1);
  });
  it('keeps a sector of only very rough boulders as its sketch draws it, not a larger stored polygon (Torre, 11-10)',async()=>{
    const y=48,dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),dy=(metres:number)=>metres/110_540;
    // A stored polygon from an older reading, 1 km across, and five very rough boulders the sketch spreads over 60 m.
    const big={type:'Polygon' as const,coordinates:[[[20,y],[20+dx(1000),y],[20+dx(1000),y+dy(1000)],[20,y+dy(1000)],[20,y]]]};
    const area=await create(record('AREA',region)),own=await imported(area,big);
    for(let i=0;i<5;i++){const b=record('BOULDER',own),{id,revision:_r,...fields}=b;
      await store.contribution(actor,randomUUID(),id,{key:'synthetic-guidebook-'+id,revision:1,withdrawn:false,claimIds:[],
        fields:{...fields,sources:[{sourceId:randomUUID(),subjectId:randomUUID()}],
          spatial:{...b.spatial,point:point(20+dx(400+i*15),y+dy(400)),precision:'SKETCH' as const,horizontalUncertaintyMetres:2000}}});}
    const sector=await store.record(own,scopes),size=await metric('SELECT ST_Area(ST_GeomFromGeoJSON($1)::geography) value',sector.spatial.footprint);
    // The sketch's ground: the 60 m row with the sector margin, not the stored square kilometre.
    expect(size).toBeLessThan(60*30+Math.PI*15*15+500);
    expect(await covers(sector.spatial.footprint,point(20+dx(430),y+dy(400)))).toBe(true);
  });
  it('keeps a sketch-only sector as its sketch draws it and pulls in only a far outlier',async()=>{
    const area=await create(record('AREA',region)),y=49,own=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),dy=(metres:number)=>metres/110_540;
    const sketch=(x:number,yy:number)=>{const b=record('BOULDER',own);
      return {...b,spatial:{...b.spatial,point:point(x,yy),precision:'SKETCH' as const,horizontalUncertaintyMetres:1000}};};
    // Ten boulders the sketch spreads over 180 m, none located, and one the calculation threw 3 km out.
    const core=Array.from({length:10},(_,i)=>sketch(-1.5+dx(i*20),y+dy((i%3)*30)));
    for(const b of core)await create(b);
    const far=sketch(-1.5+dx(3000),y);await create(far);
    const sector=await store.record(own,scopes);
    for(const b of core){const shown=await store.record(b.id,scopes);expect(shown.spatial.point).toEqual(b.spatial.point);}
    const pulled=(await store.record(far.id,scopes)).spatial.point!;
    expect(pulled.coordinates[0]).toBeGreaterThan(-1.5+dx(180));expect(pulled.coordinates[0]).toBeLessThan(-1.5+dx(400));
    expect(await covers(sector.spatial.footprint,pulled)).toBe(true);
    // Drawn round the sketch's own spread like any sector, not squashed into a 60 m circle.
    expect(await squareMetres(sector.spatial.footprint)).toBeGreaterThan(180*60);
  });
  it('joins boulder groups of one sector that stand apart into one piece of ground',async()=>{
    const area=await create(record('AREA',region)),y=43,sector=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),spots=[0,10,20,30,140,150,160].map(m=>-4+dx(m));
    for(const x of spots)await create(precise(sector,x,y));
    // A boulder the guide places in this sector lies inside it, even a kilometre out (an alarm, not a hidden marker).
    await create(precise(sector,-4+dx(1200),y));
    const footprint=(await store.record(sector,scopes)).spatial.footprint;
    expect(await pieces(footprint)).toBe(1);
    for(const x of [...spots,-4+dx(1200)])expect(await covers(footprint,point(x,y))).toBe(true);
    // Their hull with the sector margin: a smooth band 30 m wide, no bulbs joined by narrow strips.
    const size=await squareMetres(footprint);expect(size).toBeGreaterThan(1200*30*0.95);expect(size).toBeLessThan(1200*30+Math.PI*15*15+2000);
  });
  it('hugs its own boulders only where its hull would take in another sector\'s boulder',async()=>{
    const area=await create(record('AREA',region)),y=48,bent=await imported(area),beside=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),dy=(metres:number)=>metres/110_540;
    // An L of boulders with another sector's boulder standing in its corner, 60 m from either arm.
    const spots:[number,number][]=[];for(let i=0;i<=10;i++)spots.push([-2+dx(i*10),y]);for(let i=1;i<=10;i++)spots.push([-2,y+dy(i*10)]);
    for(const [x,yy] of spots)await create(precise(bent,x,yy));
    const corner=point(-2+dx(60),y+dy(60));await create({...precise(beside,-2+dx(60),y+dy(60))});
    const footprint=(await store.record(bent,scopes)).spatial.footprint;
    for(const [x,yy] of spots)expect(await covers(footprint,point(x,yy))).toBe(true);
    expect(await covers(footprint,corner)).toBe(false);
    expect(await pieces(footprint)).toBe(1);
  });
  it('never lets the stated polygon of a sector nobody located cut through another sector\'s boulders',async()=>{
    const area=await create(record('AREA',region)),y=44,located=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180)),spots=[0,10,20,30,40].map(m=>-3+dx(m));
    for(const x of spots)await create(precise(located,x,y));
    const empty=record('SECTOR',area);
    empty.spatial={...empty.spatial,point:point(-3+dx(20),y),footprint:{type:'Polygon',coordinates:[[[-3+dx(15),y-0.0001],[-3+dx(60),y-0.0001],[-3+dx(60),y+0.0001],[-3+dx(15),y+0.0001],[-3+dx(15),y-0.0001]]]}};
    await create(empty);
    const [shape,other]=await Promise.all([located,empty.id].map(id=>store.record(id,scopes)));
    expect(await pieces(shape.spatial.footprint)).toBe(1);
    for(const x of spots)expect(await covers(shape.spatial.footprint,point(x,y))).toBe(true);
    if(other.spatial.footprint)expect(await metric('SELECT ST_Area(ST_Intersection(ST_GeomFromGeoJSON($1),ST_GeomFromGeoJSON($2))) value',
      shape.spatial.footprint,other.spatial.footprint)).toBeLessThan(1e-20);
  });
  it('lets a printed coordinate with no stated uncertainty shape its sector beside the precise boulders',async()=>{
    const area=await create(record('AREA',region)),y=45,sector=await imported(area);
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180));
    for(let i=0;i<4;i++)await create(precise(sector,-2+dx(i*10),y));
    const printed=record('BOULDER',sector),far=record('BOULDER',sector);
    await create({...printed,spatial:{...printed.spatial,point:point(-2+dx(80),y),precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:null}});
    await create({...far,spatial:{...far.spatial,point:point(-2+dx(1500),y),precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:null}});
    const footprint=(await store.record(sector,scopes)).spatial.footprint;
    expect(await pieces(footprint)).toBe(1);
    expect(await covers(footprint,point(-2+dx(80),y))).toBe(true);
    expect(await covers(footprint,point(-2+dx(1500),y))).toBe(true);
  });
  it('gives the editor the same outline for a place in use, whatever was archived beside it',async()=>{
    const ownRegion=await create(record('REGION',null)),area=await create(record('AREA',ownRegion)),y=46;
    const dx=(metres:number)=>metres/(111_320*Math.cos(y*Math.PI/180));
    const sector=await imported(area);for(let i=0;i<4;i++)await create(precise(sector,-1+dx(i*10),y));
    const old=record('SECTOR',area);
    await create({...old,stage:'ARCHIVED',spatial:{...old.spatial,point:point(-1+dx(2000),y-0.02)}});
    const archivedBoulder=precise(old.id,-1+dx(2000),y-0.02);await create({...archivedBoulder,stage:'ARCHIVED'});
    const reader=new Map((await store.page(scopes,'',1000,false)).records.map(r=>[r.id,r]));
    const editor=new Map((await store.page(scopes,'',1000,true)).records.map(r=>[r.id,r]));
    expect(editor.has(old.id)).toBe(true);
    for(const id of [area,ownRegion,sector]){
      expect(editor.get(id)!.spatial.footprint).toEqual(reader.get(id)!.spatial.footprint);
      expect(editor.get(id)!.spatial.point).toEqual(reader.get(id)!.spatial.point);
    }
    expect(await covers(editor.get(area)!.spatial.footprint,point(-1+dx(2000),y-0.02))).toBe(false);
  });
  it('refreshes existing caches through the audited change feed, once, while retaining all evidence',async()=>{
    const before=(await pool.query("SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}' IN('SECTOR','AREA','REGION') ORDER BY id")).rows;
    const rough=(await pool.query(`SELECT count(*)::int n FROM climbing.records WHERE state#>>'{record,kind}' IN('BOULDER')
      AND jsonb_typeof(state#>'{record,spatial,point}')='object' AND (state#>>'{record,spatial,precision}'='SKETCH'
        OR coalesce((state#>>'{record,spatial,horizontalUncertaintyMetres}')::float8,0)>100)`)).rows[0].n;
    expect(rough).toBeGreaterThan(0);
    // `all` republishes every displayed outline and rough boulder; a plain refresh then finds nothing left to publish.
    const mutation=randomUUID(),first=await refreshSectorOutlines(pool,mutation,{all:true}),again=await refreshSectorOutlines(pool,mutation,{all:true});
    const shapes=(await pool.query('SELECT count(*)::int n FROM climbing.outline_shapes')).rows[0].n;
    // Places whose outline disappeared since the last publish are bumped too (and no longer published).
    expect(first.containers).toBe(shapes+first.removed);expect(shapes).toBeGreaterThan(0);expect(shapes).toBeLessThanOrEqual(before.length+rough);
    expect(again).toEqual({...first,replayed:true});
    const after=(await pool.query("SELECT id,state FROM climbing.records WHERE state#>>'{record,kind}' IN('SECTOR','AREA','REGION') ORDER BY id")).rows;
    after.forEach((row,i)=>expect(row.state.record.revision-before[i].state.record.revision).toBeLessThanOrEqual(1));
    after.forEach((row,i)=>expect(row.state).toEqual({...before[i].state,record:{...before[i].state.record,revision:row.state.record.revision}}));
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[first.reconciliation])).rows[0].n).toBe(first.containers);
    expect(await refreshSectorOutlines(pool,randomUUID())).toMatchObject({containers:0});
  });
});
