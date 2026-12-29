import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {refreshSectorOutlines} from '../src/refresh-sector-outlines.js';
import {markOutlinesDirty} from '../src/sector-outlines.js';
import {reconcileOutlines,startOutlineReconciler,outlinePassDue,OUTLINE_SCHEDULE,type OutlineReconciliation} from '../src/outline-reconciler.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';

describe('outline pass timing',()=>{
  const schedule=OUTLINE_SCHEDULE;
  it('seeds at once, waits 30 s after the newest mark, starts at most every 2 min, and never holds a mark past 5 min',()=>{
    expect(outlinePassDue(schedule,{seeded:false,marks:0,oldestMs:0,newestMs:0},Infinity)).toBe(0);
    expect(outlinePassDue(schedule,{seeded:true,marks:0,oldestMs:0,newestMs:0},Infinity)).toBeNull();
    expect(outlinePassDue(schedule,{seeded:true,marks:1,oldestMs:1000,newestMs:1000},Infinity)).toBe(29_000);
    expect(outlinePassDue(schedule,{seeded:true,marks:9,oldestMs:31_000,newestMs:31_000},Infinity)).toBe(-1000);
    // A delivery that keeps writing: the newest mark is always fresh, so the first mark's age decides.
    expect(outlinePassDue(schedule,{seeded:true,marks:400,oldestMs:299_000,newestMs:500},Infinity)).toBe(1000);
    expect(outlinePassDue(schedule,{seeded:true,marks:400,oldestMs:301_000,newestMs:500},Infinity)).toBe(-1000);
    expect(outlinePassDue(schedule,{seeded:true,marks:2,oldestMs:60_000,newestMs:40_000},30_000)).toBe(90_000);
  });
});

// Writers only mark that outlines may have moved; on 2026-11-09 bumping every container of the affected families
// inside the write rewrote ~900 records per delivery. The reconciler gives a revision only where a shape changed.
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('outline reconciler',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-outline-editor',decisionId:'synthetic-decision'};
  const point=(x:number,y=40)=>({type:'Point' as const,coordinates:[x,y] as [number,number]});
  const record=(kind:ClimbingRecord['kind'],parentId:string|null,id=randomUUID()):ClimbingRecord=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId,name:'Reconciler fixture',description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  const boulder=(parent:string,x:number,y=40)=>{const r=record('BOULDER',parent);
    return {...r,spatial:{...r.spatial,point:point(x,y),precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:5}};};
  const create=async(r:ClimbingRecord)=>{await store.create(actor,randomUUID(),r);return r.id;};
  const edit=async(id:string,patch:Record<string,unknown>)=>{
    const current=(await pool.query('SELECT revision::int revision,state FROM climbing.records WHERE id=$1',[id])).rows[0];
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:current.revision,reset:[],patch});};
  const move=(id:string,x:number,y=40)=>edit(id,{spatial:{point:point(x,y),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]}});
  const bumpedBy=async(pass:OutlineReconciliation)=>pass.mutationId?(await pool.query(
    'SELECT record_id FROM climbing.changes WHERE mutation_id=$1 ORDER BY record_id',[pass.mutationId])).rows.map(row=>row.record_id as string):[];
  const marks=async()=>(await pool.query<{n:number}>('SELECT count(*)::int n FROM climbing.outline_dirty')).rows[0]!.n;
  const reconcilerChanges=async()=>(await pool.query<{n:number}>(
    "SELECT count(*)::int n FROM climbing.changes WHERE actor='service:rockexplorer:outline-reconciler'")).rows[0]!.n;
  const region=randomUUID(),eastArea=randomUUID(),westArea=randomUUID(),east=randomUUID(),west=randomUUID();
  let b1:string,b2:string,inner:string;
  const chain=()=>[east,eastArea,region].sort();

  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='outline_reconciler_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql',
      '007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql',
      '012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    // Two areas a degree apart, one sector each: a triangle of boulders round an inner one, and a pair.
    await create(record('REGION',null,region));await create(record('AREA',region,eastArea));await create(record('AREA',region,westArea));
    await create(record('SECTOR',eastArea,east));await create(record('SECTOR',westArea,west));
    // Stabilise the representative point order across both branches.
    const add=(n:number,id:number,y=40)=>create({...boulder(east,n,y),id:'00000000-0000-4000-8000-00000000000'+id});
    b1=await add(-8,1);b2=await add(-8.001,2);await add(-8.0005,3,40.001);
    inner=await create(boulder(east,-8.0005,40.0003));
    await create(boulder(west,-9));await create(boulder(west,-9.001));
    // A rough boulder keeps its own position.
    const rough=boulder(west,-9.01);await create({...rough,spatial:{...rough.spatial,horizontalUncertaintyMetres:500}});
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});

  it('seeds the published shapes on first use without bumping, and clears the marks made before',async()=>{
    expect(await marks()).toBeGreaterThan(0);
    const seed=await reconcileOutlines(pool);
    expect(seed).toMatchObject({outcome:'seeded',bumped:0,mutationId:null,added:5,removed:0,moved:0});
    expect((await pool.query('SELECT count(*)::int n FROM climbing.outline_shapes WHERE footprint IS NULL')).rows[0].n).toBe(5);
    expect(await reconcilerChanges()).toBe(0);expect(await marks()).toBe(0);
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'idle',bumped:0});
  });
  it('gives a revision only to the sector, area and region whose outline a moved boulder changed',async()=>{
    const before=(await pool.query('SELECT max(sequence)::text n FROM climbing.changes')).rows[0].n;
    await move(b1,-7.999);
    // The write itself rewrites only the moved boulder; the neighbours follow once reconciled.
    expect((await store.replica('rockdev-cache',before,250)).entries.map(entry=>entry.id)).toEqual([b1]);
    const pass=await reconcileOutlines(pool);
    expect(pass).toMatchObject({outcome:'reconciled',marks:1,bumped:3,added:0,removed:0,moved:3});
    expect(await bumpedBy(pass)).toEqual(chain());
    expect((await store.replica('rockdev-cache',before,250)).entries.map(entry=>entry.id).sort()).toEqual([b1,...chain()].sort());
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'idle'});
  });
  it('bumps nothing when a non-anchor boulder moves or an obsolete visibility edit is rejected',async()=>{
    await move(inner,-8.0005,40.0004);
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'reconciled',marks:1,bumped:0,added:0,removed:0,moved:0,mutationId:null});
    await expect(edit(inner,{visibility:'PRIVATE'} as never)).rejects.toThrow();
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'idle'});
    expect(await marks()).toBe(0);
  });
  it('bumps the chain when a boulder that shapes it is archived',async()=>{
    await edit(b1,{stage:'ARCHIVED'});
    const pass=await reconcileOutlines(pool);
    expect(await bumpedBy(pass)).toEqual(chain());
  });
  it('changes nothing when it fails between compute and bump, and the rerun gives the same answer once',async()=>{
    await move(b2,-8.002);
    const changes=await reconcilerChanges();
    await expect(reconcileOutlines(pool,{afterCompute:()=>{throw Error('synthetic crash');}})).rejects.toThrow('synthetic crash');
    expect(await reconcilerChanges()).toBe(changes);expect(await marks()).toBe(1);
    const rerun=await reconcileOutlines(pool);
    expect(await bumpedBy(rerun)).toEqual(chain());
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'idle'});
  });
  it('leaves a mark made during the compute for the next pass, which publishes that write too',async()=>{
    await move(b2,-8.0015);
    const first=await reconcileOutlines(pool,{afterCompute:()=>move(b2,-8.0017)});
    expect(first).toMatchObject({marks:1,bumped:3});expect(await marks()).toBe(1);
    const second=await reconcileOutlines(pool);
    expect(second).toMatchObject({marks:1});expect(await bumpedBy(second)).toEqual(chain());
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'idle'});
  });
  it('coalesces a burst of 50 marks into one or two passes',async()=>{
    const passes:OutlineReconciliation[]=[],errors:unknown[]=[];
    const stop=startOutlineReconciler(pool,{schedule:{debounceMs:400,spacingMs:5000,maxWaitMs:20_000,pollMs:100},
      onPass:pass=>{if(pass.outcome!=='idle')passes.push(pass);},onError:error=>errors.push(error)});
    try{
      await move(b2,-8.0019);
      for(let i=0;i<49;i++){await markOutlinesDirty(pool,randomUUID());await new Promise(resolve=>setTimeout(resolve,20));}
      const deadline=Date.now()+30_000;
      while(await marks()>0&&Date.now()<deadline){
        const result=await stop.run(randomUUID());
        if(!('wait' in result))throw Error('Outline pass failed');
        await new Promise(resolve=>setTimeout(resolve,result.wait));
      }
      await new Promise(resolve=>setTimeout(resolve,1000));
    }finally{await stop();}
    expect(errors).toEqual([]);expect(await marks()).toBe(0);
    expect(passes.length).toBeGreaterThanOrEqual(1);expect(passes.length).toBeLessThanOrEqual(2);
    expect(passes.reduce((n,pass)=>n+pass.marks,0)).toBe(50);
    expect(passes.reduce((n,pass)=>n+pass.bumped,0)).toBe(3);
  },40_000);
  it('runs one pass at a time across processes',async()=>{
    const holder=await pool.connect();
    try{
      await holder.query("SELECT pg_advisory_lock(hashtextextended('climbing:outline-reconciler',0))");
      await markOutlinesDirty(pool,randomUUID());
      expect(await reconcileOutlines(pool)).toMatchObject({outcome:'busy'});
    }finally{await holder.query("SELECT pg_advisory_unlock(hashtextextended('climbing:outline-reconciler',0))");holder.release();}
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'reconciled',marks:1,bumped:0});
  });
  it('republishes, on the forced pass after start, shapes that changed without a mark (a new drawing algorithm)',async()=>{
    // Stands in for a release that draws outlines differently: the shape moves, but no writer marked it.
    await pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,spatial,point}','{"type":"Point","coordinates":[-7.998,40]}')
      WHERE id=$1`,[b2]);
    expect(await reconcileOutlines(pool)).toMatchObject({outcome:'idle'});
    const forced=await reconcileOutlines(pool,{force:true});
    expect(forced).toMatchObject({outcome:'reconciled',marks:0});expect(await bumpedBy(forced)).toEqual(chain());
    expect(await reconcileOutlines(pool,{force:true})).toMatchObject({outcome:'reconciled',bumped:0});
  });
  it('refreshes as a forced pass, idempotent by mutation, and republishes every shape only when asked',async()=>{
    const records=async()=>(await pool.query('SELECT id,state FROM climbing.records ORDER BY id')).rows;
    const before=await records(),mutation=randomUUID();
    const first=await refreshSectorOutlines(pool,mutation),again=await refreshSectorOutlines(pool,mutation);
    expect(first).toMatchObject({outcome:'reconciled',containers:0,all:false});expect(again).toEqual({...first,replayed:true});
    expect(await records()).toEqual(before);
    await expect(refreshSectorOutlines(pool,mutation,{all:true})).rejects.toThrow(/already used/u);
    // Republishing everything rewrites revisions only, never evidence.
    const all=await refreshSectorOutlines(pool,randomUUID(),{all:true});
    const shapes=(await pool.query<{n:number}>('SELECT count(*)::int n FROM climbing.outline_shapes')).rows[0]!.n;
    expect(all).toMatchObject({outcome:'reconciled',all:true});expect(all.containers).toBe(shapes);
    const after=new Map((await records()).map(row=>[row.id,row.state]));
    for(const row of before){const state=after.get(row.id),bumped=state.record.revision!==row.state.record.revision;
      expect(state).toEqual(bumped?{...row.state,record:{...row.state.record,revision:row.state.record.revision+1}}:row.state);}
    // Before anything was published (an empty table), `all` seeds and bumps every shape too.
    await pool.query('DELETE FROM climbing.outline_shapes');await pool.query('DELETE FROM climbing.outline_watermarks');
    expect(await refreshSectorOutlines(pool,randomUUID(),{all:true})).toMatchObject({outcome:'seeded',containers:shapes,added:shapes});
    expect(await reconcileOutlines(pool,{force:true})).toMatchObject({outcome:'reconciled',bumped:0});
  });
});
