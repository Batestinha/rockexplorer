import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {reconcileOutlines} from '../src/outline-reconciler.js';
import {runApproachTerminalPass,runApproachDerivationsPass,derivationsScope} from '../src/approach-terminal-schedule.js';
import {computedApproachIdentity} from '../src/computed-approaches.js';
import type {TerrainSampler} from '../src/terrain-sampler.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import {projectAccess} from '../../../src/climbing/access-projection.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';

// Approach derivations (user 2026-11-19) on the real store: a preview writes nothing; apply writes metrics and each
// sector's preferred approach once; an unchanged graph writes nothing; the owner's computed walk for a sector whose source
// states none goes through the same terminal boundary.
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('approach derivations',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-approach-editor',decisionId:'synthetic-decision'};
  const point=(x:number,y=40)=>({type:'Point' as const,coordinates:[x,y] as [number,number]});
  const record=(kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<ClimbingRecord>={},id=randomUUID()):ClimbingRecord=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId,name:'Derivation fixture '+kind,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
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
  const counters=async()=>(await pool.query(`SELECT (SELECT coalesce(max(sequence),0)::text FROM climbing.changes) changes,
    (SELECT count(*)::int FROM climbing.mutations) mutations,(SELECT md5(string_agg(id||':'||revision,',' ORDER BY id)) FROM climbing.records) records`)).rows[0];
  // Terrain rising 5% eastward; ground north of the second walk is a cliff (50°).
  const terrain:TerrainSampler={pin:{sourceId:'dgt-mainland-topographic-terrain',file:'mainland-terrain-'+'e'.repeat(64)+'.pmtiles',sha256:'e'.repeat(64),slopeMethod:'DTM_DERIVED_10M'},
    failures:()=>0,heights:async points=>points.map(p=>(p.coordinate[0]+8.1)*85_000*0.05),
    besideSlopes:async points=>points.map(p=>[p.coordinate[1]>40.0006?50:10,10])};
  const region=randomUUID(),area=randomUUID(),sector=randomUUID(),parking=randomUUID(),approaches=[randomUUID(),randomUUID()];
  const quiet=randomUUID(),quietParking=randomUUID();

  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='approach_derivations_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql',
      '007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql',
      '012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    await create(record('REGION',null,{},region));await create(record('AREA',region,{},area));await create(record('SECTOR',area,{},sector));
    for(const [x,y] of [[-8,40],[-8.001,40],[-8.0005,40.001]] as const)await create(boulder(sector,x,y));
    await create(record('SECTOR',area,{},quiet));for(const [x,y] of [[-8.02,40],[-8.021,40.0005]] as const)await create(boulder(quiet,x,y));
    await reconcileOutlines(pool);
    // Two walks from the west that cross into the sector; the northern one runs along a cliff edge.
    const [x,y]=westmost(await outline(sector));
    await create(record('PARKING',area,{spatial:{point:point(x-mx(300),y),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]},sectorIds:[sector]},parking));
    for(const [i,id] of approaches.entries()){const segment=randomUUID(),north=i*0.0007;
      await create(record('PATH_SEGMENT',area,{line:{type:'LineString',coordinates:[[x-mx(300),y],[x-mx(250),y+north],[x+mx(20),y+north]]}},segment));
      await create(record('APPROACH',area,{sectorId:sector,parkingId:parking,segmentIds:[segment]},id));}
    const [qx,qy]=westmost(await outline(quiet));
    await create(record('PARKING',area,{spatial:{point:point(qx-mx(60),qy),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:5,evidenceIds:[]},sectorIds:[quiet]},quietParking));
    await runApproachTerminalPass(pool,store,undefined);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});

  // With CLIMBING_APPROACH_DERIVATIONS off (the dark 2.4.4 activation), readers on 2.4.3's strict schemas (Rockingest 3c's
  // copy) must never meet a field they do not know: not in records, not in the change log, on any write path.
  const UNKNOWN_TO_243=/"(approachMetrics|computedApproach|wayDistanceMetres|approachNotStated)"|"approachPreference":\s*\{[^}]*"basis"/u;
  it('writes nothing 2.4.3 does not know while dark, the parking re-measure included',async()=>{
    const network={binding:{releaseId:'release-1',manifestSha256:'a'.repeat(64)},route:()=>undefined,connect:()=>undefined,holds:()=>true,
      nearest:(p:[number,number])=>({coordinate:p,distanceMetres:3,highway:'residential'})};
    const router={forLines:async()=>network,evidence:async()=>{throw Error('no Valhalla call while dark');}} as never;
    await runApproachTerminalPass(pool,store,router);
    // The covered:false path: a stored "no way" is measured again, and written back with 2.4.3's fields only.
    const p=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[parking])).rows[0].state;
    p.derivations={...p.derivations,parkingRoad:{distanceMetres:null,searchedMetres:1000,covered:false,networkReleaseId:'release-1'}};
    p.record={...p.record,parkingRoad:p.derivations.parkingRoad,revision:p.record.revision+1};
    await pool.query('UPDATE climbing.records SET revision=revision+1,state=$2 WHERE id=$1',[parking,JSON.stringify(p)]);
    await runApproachTerminalPass(pool,store,router);
    expect((await graph()).get(parking)!.parkingRoad).toEqual({distanceMetres:3,searchedMetres:1000,covered:true,networkReleaseId:'release-1'});
    const leaked=async(table:'records'|'changes')=>(await pool.query(`SELECT state::text s FROM climbing.${table}`)).rows.filter(r=>UNKNOWN_TO_243.test(r.s)).length;
    expect(await leaked('records')).toBe(0);expect(await leaked('changes')).toBe(0);
  });
  it('previews without a single write, then applies metrics and the preferred approach once',async()=>{
    const before=await counters(),preview=await store.approachDerivations(terrain,{apply:false});
    expect(await counters()).toEqual(before);
    expect(preview.plan.entries.filter(e=>e.sectorId===sector).map(e=>e.changed)).toEqual([true,true]);
    const pass=await runApproachDerivationsPass(pool,store,()=>terrain);
    expect(pass.mutationId).not.toBeNull();
    const records=await graph(),[a,b]=approaches.map(id=>records.get(id)!);
    expect(a!.approachMetrics).toMatchObject({steepnessStars:3,exposure:{rating:'LOW'},basis:{slopeMethod:'DTM_DERIVED_10M'}});
    expect(b!.approachMetrics?.exposure.rating).toBe('HIGH');
    expect(a!.approachPreference).toMatchObject({preferred:true,tier:1,basis:'COMPUTED'});
    expect(b!.approachPreference).toMatchObject({preferred:false,tier:2,basis:'COMPUTED'});
    const access=projectAccess([...records.values()]).approaches??[];
    expect(JSON.stringify(access)).toContain('"preferred":true');
    expect((await pool.query('SELECT scope FROM climbing.approach_terminal_watermarks WHERE scope=$1',[derivationsScope(terrain.pin)])).rows).toHaveLength(1);
  });
  it('writes nothing when nothing changed, and reruns when an approach is added',async()=>{
    expect((await runApproachDerivationsPass(pool,store,()=>terrain)).mutationId).toBeNull();
    // A person ranks the cliff walk first: it stays theirs; the other becomes tier 2.
    await edit(approaches[1]!,{approachPreference:{preferred:true,tier:1,revision:5}});
    await runApproachDerivationsPass(pool,store,()=>terrain);
    const records=await graph();
    expect(records.get(approaches[1]!)!.approachPreference).toEqual({preferred:true,tier:1,revision:5});
    expect(records.get(approaches[0]!)!.approachPreference).toMatchObject({preferred:false,tier:2,basis:'COMPUTED'});
  });
  it('computes a walk for a sector whose source states no approach, through the terminal pass, and prefers it',async()=>{
    await edit(quiet,{approachNotStated:{evidenceIds:[randomUUID()]}});
    const router={forLines:async()=>undefined,evidence:async(_s:string,request:{route:{from:[number,number];to:[number,number]}})=>({proofSha256:'b'.repeat(64),graphSha256:'c'.repeat(64),
      coverage:'INSIDE',route:{status:'ROUTED',coordinates:[request.route.from,[(request.route.from[0]+request.route.to[0])/2,request.route.from[1]+0.00003],request.route.to],
        distanceMetres:70,graphSha256:'c'.repeat(64)}})} as never;
    const before=await counters(),preview=await store.approachTerminals(router,{apply:false});
    expect(await counters()).toEqual(before);expect(preview.plan.computed).toEqual([expect.objectContaining({sectorId:quiet,outcome:'CREATED',route:'ROUTED'})]);
    // Off by default: the writer waits for its readers (CLIMBING_APPROACH_DERIVATIONS).
    expect((await runApproachTerminalPass(pool,store,router)).plan.computed).toEqual([]);
    await runApproachTerminalPass(pool,store,router,{computed:true});await runApproachTerminalPass(pool,store,router,{computed:true});
    await runApproachDerivationsPass(pool,store,()=>terrain);
    const records=await graph(),computed=records.get(computedApproachIdentity(quiet))!;
    expect(computed).toMatchObject({kind:'APPROACH',sectorId:quiet,parkingId:quietParking,computedApproach:{route:'ROUTED'},
      approachPreference:{preferred:true,basis:'SINGLE_CANDIDATE'}});
    expect(['ON_BORDER','CROSSED']).toContain(computed.approachTerminal?.outcome);
    expect(()=>projectAccess([...records.values()])).not.toThrow();
  });
});
