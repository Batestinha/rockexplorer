import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {reconcileOutlines} from '../src/outline-reconciler.js';
import {runApproachTerminalPass,terminalPassDue,TERMINAL_SCHEDULE} from '../src/approach-terminal-schedule.js';
import {extensionIdentity} from '../src/approach-terminals.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import {nearestOnOutline} from '../../../src/climbing/approach-terminal.js';
import {approachGeometry} from '../../../src/climbing/access-presentation.js';
import {projectAccess} from '../../../src/climbing/access-projection.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';

describe('approach terminal pass timing',()=>{
  it('waits for the reviewed first pass, then follows changes on the outline schedule',()=>{
    expect(terminalPassDue(TERMINAL_SCHEDULE,{seeded:false,changes:5,oldestMs:0,newestMs:0},Infinity)).toBeNull();
    expect(terminalPassDue(TERMINAL_SCHEDULE,{seeded:true,changes:0,oldestMs:0,newestMs:0},Infinity)).toBeNull();
    expect(terminalPassDue(TERMINAL_SCHEDULE,{seeded:true,changes:1,oldestMs:1000,newestMs:1000},Infinity)).toBe(29_000);
  });
});

// The user (2026-11-10): the approach line itself must touch its sector's border, and keep touching it as the border
// changes; no dashed connector. The owner stores the end: a cut, or a generated extension, against the published outline.
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('approach terminals',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-approach-editor',decisionId:'synthetic-decision'};
  const point=(x:number,y=40)=>({type:'Point' as const,coordinates:[x,y] as [number,number]});
  const record=(kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<ClimbingRecord>={},id=randomUUID()):ClimbingRecord=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId,name:'Terminal fixture '+kind,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
  const boulder=(parent:string,x:number,y=40)=>{const r=record('BOULDER',parent);
    return {...r,spatial:{...r.spatial,point:point(x,y),precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:5}};};
  const create=async(r:ClimbingRecord)=>{await store.create(actor,randomUUID(),r);return r.id;};
  const state=async(id:string)=>(await pool.query('SELECT revision::int revision,state FROM climbing.records WHERE id=$1',[id])).rows[0];
  const edit=async(id:string,patch:Record<string,unknown>)=>store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:(await state(id)).revision,reset:[],patch});
  const graph=async()=>new Map((await pool.query('SELECT state FROM climbing.records')).rows.map(row=>[row.state.record.id,row.state.record as ClimbingRecord]));
  const outline=async(id:string)=>(await pool.query('SELECT footprint FROM climbing.outline_shapes WHERE record_id=$1',[id])).rows[0].footprint as SectorPolygon;
  const westmost=(polygon:SectorPolygon)=>{const ring=(polygon.type==='Polygon'?polygon.coordinates[0]:polygon.coordinates[0]![0])!;
    return ring.reduce((a,b)=>b[0]!<a[0]!?b:a) as [number,number];};
  const mx=(metres:number)=>metres/(111_320*Math.cos(40*Math.PI/180));
  const region=randomUUID(),area=randomUUID(),sector=randomUUID(),parking=randomUUID(),segment=randomUUID(),approach=randomUUID();
  let boulders:string[]=[];

  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='approach_terminals_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql',
      '007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql',
      '012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    await create(record('REGION',null,{},region));await create(record('AREA',region,{},area));await create(record('SECTOR',area,{},sector));
    boulders=[await create(boulder(sector,-8)),await create(boulder(sector,-8.001)),await create(boulder(sector,-8.0005,40.001))];
    await reconcileOutlines(pool);
    // The walk comes from the west and stops 15 m short of the sector's published outline.
    const [x,y]=westmost(await outline(sector));
    await create(record('PARKING',area,{spatial:{point:point(x-mx(400),y),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]},sectorIds:[sector]},parking));
    await create(record('PATH_SEGMENT',area,{line:{type:'LineString',coordinates:[[x-mx(400),y],[x-mx(15),y]]}},segment));
    await create(record('APPROACH',area,{sectorId:sector,parkingId:parking,segmentIds:[segment]},approach));
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});

  it('previews without writing, then finishes a short walk with a generated extension ending on the outline',async()=>{
    const before=(await state(approach)).revision;
    const preview=await store.approachTerminals(undefined,{apply:false});
    expect(preview.plan.entries).toEqual([expect.objectContaining({approachId:approach,outcome:'EXTENDED',route:'FREE',changed:true})]);
    expect((await state(approach)).revision).toBe(before);
    const pass=await runApproachTerminalPass(pool,store,undefined);
    expect(pass.mutationId).not.toBeNull();
    const records=await graph(),stored=records.get(approach)!,extension=records.get(extensionIdentity(approach))!;
    expect(stored.segmentIds).toEqual([segment,extension.id]);
    expect(stored.approachTerminal).toMatchObject({outcome:'EXTENDED',route:'FREE',extensionId:extension.id});
    expect(stored.approachTerminal!.gapMetres).toBeCloseTo(15,0);
    expect(extension).toMatchObject({kind:'PATH_SEGMENT',generated:true});
    // Access records require UUID segment identities (11-10: a non-UUID extension broke projectAccess).
    expect(extension.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(()=>projectAccess([...records.values()])).not.toThrow();
    const line=approachGeometry(stored,records)!.coordinates;
    expect(nearestOnOutline(await outline(sector),line.at(-1)!)!.distance).toBeLessThan(.05);
    // The authored segment is untouched.
    expect(records.get(segment)!.line!.coordinates.at(-1)![0]).toBeCloseTo(westmost(await outline(sector))[0]-mx(15),12);
    expect((await pool.query('SELECT sequence::text FROM climbing.approach_terminal_watermarks')).rows).toHaveLength(1);
  });
  it('replaces a legacy non-UUID extension with a UUID one, archiving the old segment',async()=>{
    const [x,y]=westmost(await outline(sector)),walk=randomUUID(),seg=randomUUID(),legacy='approach-terminal-'+'a'.repeat(32);
    await create(record('PATH_SEGMENT',area,{line:{type:'LineString',coordinates:[[x-mx(300),y+.0003],[x-mx(12),y+.0003]]}},seg));
    await create(record('APPROACH',area,{sectorId:sector,parkingId:parking,segmentIds:[seg]},walk));
    // As written before 1.13.48: the generated segment under its old identity, appended by the approach's terminal.
    const fields={...record('PATH_SEGMENT',area,{generated:true,line:{type:'LineString',coordinates:[[x-mx(12),y+.0003],[x,y+.0003]]}},legacy)};
    const {id:_i,revision:_r,...segmentFields}=fields;
    await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[legacy,JSON.stringify({record:{...fields,revision:1},createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{},derivations:segmentFields})]);
    const a=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[walk])).rows[0].state;
    a.derivations={...a.derivations,approachTerminal:{outcome:'EXTENDED',cut:null,extensionId:legacy,route:'FREE',gapMetres:12,outlineSha256:'d'.repeat(64)}};
    a.record={...a.record,segmentIds:[seg,legacy],approachTerminal:a.derivations.approachTerminal,revision:a.record.revision+1};
    await pool.query('UPDATE climbing.records SET revision=revision+1,state=$2 WHERE id=$1',[walk,JSON.stringify(a)]);
    await runApproachTerminalPass(pool,store,undefined);
    const records=await graph(),stored=records.get(walk)!,ext=extensionIdentity(walk);
    expect(stored.segmentIds).toEqual([seg,ext]);expect(records.get(legacy)!.stage).toBe('ARCHIVED');
    expect(()=>projectAccess([...records.values()])).not.toThrow();
  });
  it('writes nothing when nothing moved',async()=>{
    const pass=await runApproachTerminalPass(pool,store,undefined);
    expect(pass.mutationId).toBeNull();expect(pass.plan.changed.size).toBe(0);
  });
  it('follows the outline when the sector grows past the end: the walk is cut and the extension archived',async()=>{
    await edit(boulders[1]!,{spatial:{point:point(-8.0035),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]}});
    await reconcileOutlines(pool);
    await runApproachTerminalPass(pool,store,undefined);
    const records=await graph(),stored=records.get(approach)!;
    expect(stored.approachTerminal).toMatchObject({outcome:'CROSSED',extensionId:null});
    expect(stored.segmentIds).toEqual([segment]);
    expect(records.get(extensionIdentity(approach))!.stage).toBe('ARCHIVED');
    const line=approachGeometry(stored,records)!.coordinates;
    expect(nearestOnOutline(await outline(sector),line.at(-1)!)!.distance).toBeLessThan(.05);
  });
  it('regenerates the same extension in place when the outline shrinks back',async()=>{
    await edit(boulders[1]!,{spatial:{point:point(-8.001),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]}});
    await reconcileOutlines(pool);
    await runApproachTerminalPass(pool,store,undefined);
    const records=await graph();
    expect(records.get(approach)!.approachTerminal).toMatchObject({outcome:'EXTENDED',extensionId:extensionIdentity(approach)});
    expect(records.get(extensionIdentity(approach))!.stage).not.toBe('ARCHIVED');
  });
  it('treats an extension a person edited as theirs: never regenerated, extended beyond only if needed',async()=>{
    const id=extensionIdentity(approach),current=(await graph()).get(id)!.line!.coordinates;
    // The person redraws the end with an extra vertex but keeps it on the border.
    const middle=[(current[0]![0]+current.at(-1)![0])/2,current[0]![1]+.00001];
    await edit(id,{line:{type:'LineString',coordinates:[current[0],middle,current.at(-1)]}});
    await runApproachTerminalPass(pool,store,undefined);
    const records=await graph(),stored=records.get(approach)!;
    expect(stored.approachTerminal).toMatchObject({adoptedIds:[id],extensionId:null});
    expect(['ON_BORDER','CROSSED']).toContain(stored.approachTerminal!.outcome);
    expect(stored.segmentIds).toEqual([segment,id]);
    expect(records.get(id)!.line!.coordinates).toHaveLength(3);
  });
  it('lets a person edit the segment before a generated extension, and draws a new end after it',async()=>{
    const [x,y]=westmost(await outline(sector)),walk=randomUUID(),seg=randomUUID();
    await create(record('PATH_SEGMENT',area,{line:{type:'LineString',coordinates:[[x-mx(300),y-.0002],[x-mx(12),y-.0002]]}},seg));
    await create(record('APPROACH',area,{sectorId:sector,parkingId:parking,segmentIds:[seg]},walk));
    await runApproachTerminalPass(pool,store,undefined);
    const ext=extensionIdentity(walk);
    expect((await graph()).get(walk)!.segmentIds).toEqual([seg,ext]);
    // Moving the end back and sideways also invalidates any interior terminal cut: the edit must still land.
    await edit(seg,{line:{type:'LineString',coordinates:[[x-mx(300),y-.0002],[x-mx(18),y-.00015]]}});
    const detached=(await graph()).get(walk)!;
    expect(detached.segmentIds).toEqual([seg]);expect(detached.approachTerminal).toBeUndefined();
    await runApproachTerminalPass(pool,store,undefined);
    const again=(await graph()),redrawn=again.get(walk)!;
    expect(redrawn.segmentIds).toEqual([seg,ext]);
    expect(again.get(ext)!.line!.coordinates[0]).toEqual(redrawn.approachTerminal!.cut?.at??[x-mx(18),y-.00015]);
    expect(nearestOnOutline(await outline(sector),approachGeometry(redrawn,again)!.coordinates.at(-1)!)!.distance).toBeLessThan(.05);
  });
  it('reports a gap too wide to bridge instead of drawing a line',async()=>{
    const [x,y]=westmost(await outline(sector)),far=randomUUID(),walk=randomUUID();
    await create(record('PATH_SEGMENT',area,{line:{type:'LineString',coordinates:[[x-mx(500),y+.0001],[x-mx(120),y+.0001]]}},far));
    await create(record('APPROACH',area,{sectorId:sector,parkingId:parking,segmentIds:[far]},walk));
    await runApproachTerminalPass(pool,store,undefined);
    const stored=(await graph()).get(walk)!;
    expect(stored.approachTerminal).toMatchObject({outcome:'UNREACHED',extensionId:null,route:null});
    expect(stored.segmentIds).toEqual([far]);
    const finding=(await pool.query("SELECT detail FROM climbing.import_findings WHERE record_id=$1 AND code='approach_border_unreached'",[walk])).rows;
    expect(finding).toHaveLength(1);expect(finding[0].detail.gapMetres).toBeGreaterThan(100);
  });
  it('preserves authored bends, detaches moved attachments and retains a legacy cut-attached extension after a human edit',async()=>{
    const isolated=randomUUID(),localParking=randomUUID(),walk=randomUUID(),seg=randomUUID();
    await create(record('SECTOR',area,{},isolated));
    const localBoulders:string[]=[];
    for(const [bx,by] of [[-7.99,40],[-7.991,40],[-7.9905,40.001]])localBoulders.push(await create(boulder(isolated,bx!,by!)));
    await reconcileOutlines(pool);
    const [x,y]=westmost(await outline(isolated));
    await create(record('PARKING',area,{spatial:{point:point(x-mx(300),y),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]},sectorIds:[isolated]},localParking));
    const coordinates=[[x-mx(300),y],[x-mx(306),y],[x-mx(25),y],[x-mx(35),y+.00005]];
    await create(record('PATH_SEGMENT',area,{line:{type:'LineString',coordinates}},seg));
    await create(record('APPROACH',area,{sectorId:isolated,parkingId:localParking,segmentIds:[seg]},walk));
    await store.approachTerminals(undefined,{apply:true,only:new Set([walk])});
    const records=await graph(),stored=records.get(walk)!,ext=records.get(extensionIdentity(walk))!;
    expect(stored.approachTerminal).toMatchObject({cut:null,extensionId:ext.id});expect(stored.approachTerminal!.start).toBeUndefined();
    expect(ext.line!.coordinates[0]).toEqual(coordinates.at(-1));
    expect(records.get(seg)!.line!.coordinates).toEqual(coordinates);
    expect(()=>projectAccess([...records.values()])).not.toThrow();
    expect(nearestOnOutline(await outline(isolated),approachGeometry(stored,records)!.coordinates.at(-1)!)!.distance).toBeLessThan(.05);
    const again=await store.approachTerminals(undefined,{apply:false,only:new Set([walk])});
    expect(again.plan.changed.size).toBe(0);
    // Moving the authored line makes the old cut stale. The edit succeeds and its extension is detached.
    await edit(seg,{line:{type:'LineString',coordinates:coordinates.map(([px,py])=>[px!,py!+.0002])}});
    const edited=(await graph()).get(walk)!;
    expect(edited.segmentIds).toEqual([seg]);expect(edited.approachTerminal).toBeUndefined();
    await edit(seg,{line:{type:'LineString',coordinates}});
    await store.approachTerminals(undefined,{apply:true,only:new Set([walk])});
    // Recreate an already-persisted 1.13.54 interior attachment. The new planner must preserve it once edited,
    // even though it no longer creates such distance-only shortcuts itself.
    const held=(await state(walk)).state,oldExtension=(await state(ext.id)).state,cutAt=coordinates[2]!;
    held.derivations.approachTerminal={...held.derivations.approachTerminal,cut:{segment:0,at:cutAt}};
    held.record={...held.record,approachTerminal:held.derivations.approachTerminal,revision:held.record.revision+1};
    oldExtension.derivations.line={type:'LineString',coordinates:[cutAt,oldExtension.record.line.coordinates.at(-1)]};
    oldExtension.record={...oldExtension.record,line:oldExtension.derivations.line,revision:oldExtension.record.revision+1};
    await pool.query('UPDATE climbing.records SET revision=revision+1,state=$2 WHERE id=$1',[walk,JSON.stringify(held)]);
    await pool.query('UPDATE climbing.records SET revision=revision+1,state=$2 WHERE id=$1',[ext.id,JSON.stringify(oldExtension)]);
    const regenerated=oldExtension.record.line.coordinates as [number,number][];
    const revised=[regenerated[0]!,[(regenerated[0]![0]+regenerated.at(-1)![0])/2,regenerated[0]![1]+.000001],regenerated.at(-1)!];
    await edit(ext.id,{line:{type:'LineString',coordinates:revised}});
    await store.approachTerminals(undefined,{apply:true,only:new Set([walk])});
    const adopted=(await graph()).get(walk)!;
    expect(adopted.approachTerminal).toMatchObject({adoptedIds:[ext.id],adoptedJoins:[{segment:0,nextSegment:1}],extensionId:null});
    expect((await graph()).get(ext.id)!.line!.coordinates).toEqual(revised);
    // Move the sector away: the edited segment stays authored and a distinct generated extension finishes it.
    for(const id of localBoulders){const b=(await graph()).get(id)!;
      await edit(id,{spatial:{...b.spatial,point:point(b.spatial.point!.coordinates[0]!+.0002,b.spatial.point!.coordinates[1]!)}});}
    await reconcileOutlines(pool);
    await store.approachTerminals(undefined,{apply:true,only:new Set([walk])});
    const moved=await graph(),finished=moved.get(walk)!;
    expect(finished.approachTerminal!.extensionId).toBe(extensionIdentity(walk,1));
    expect(finished.approachTerminal!.extensionId).not.toBe(ext.id);
    expect(moved.get(ext.id)!.line!.coordinates).toEqual(revised);
    expect(moved.get(seg)!.line!.coordinates).toEqual(coordinates);
    expect(()=>projectAccess([...moved.values()])).not.toThrow();
    expect(nearestOnOutline(await outline(isolated),approachGeometry(finished,moved)!.coordinates.at(-1)!)!.distance).toBeLessThan(.05);
    expect((await store.approachTerminals(undefined,{apply:false,only:new Set([walk])})).plan.changed.size).toBe(0);
  });

});
