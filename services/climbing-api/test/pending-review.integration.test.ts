import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {ClimbingRecordSchema,type ClimbingKind,type ClimbingRecord} from '../../../src/climbing/model.js';
import {newHumanRecord} from '../../../src/climbing/record-state.js';
import {sectorOutlines} from '../src/sector-outlines.js';
import {emptySourceFields} from '../src/source-record.js';
import type {CommunityVoteEventV1} from '../../../src/climbing/ratings.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
const suite=connectionString?describe:describe.skip;
const sqlDirectory=new URL('../../../db/climbing/',import.meta.url);

function assertIsolated(url:URL){
  if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('An isolated climbing_test database is required');
}
async function migrationNames(){
  return (await readdir(sqlDirectory)).filter(name=>/^\d+_.*\.sql$/u.test(name)).sort();
}
async function applyVersions(pool:pg.Pool,from:number,to:number){
  for(const name of await migrationNames()){
    const version=Number(name.split('_')[0]!);
    if(version<from||version>to)continue;
    await pool.query(await readFile(new URL(name,sqlDirectory),'utf8'));
  }
}
async function withDatabase(prefix:string,body:(pool:pg.Pool)=>Promise<void>){
  const url=new URL(connectionString!);
  assertIsolated(url);
  const admin=new pg.Pool({connectionString}),database=prefix+randomUUID().replaceAll('-','');
  let pool:pg.Pool|undefined;
  try{
    await admin.query(`CREATE DATABASE ${database}`);
    url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    await body(pool);
  }finally{
    await pool?.end();
    await admin.query(`DROP DATABASE IF EXISTS ${database}`);
    await admin.end();
  }
}

suite('pending review stays off the public climbing database',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:randomUUID(),decisionId:'pending-review-test'};
  const point=(coordinates:[number,number])=>({
    point:{type:'Point' as const,coordinates},footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:20,evidenceIds:[] as string[],
  });
  async function make(kind:ClimbingKind,parentId:string|null,coordinates?:[number,number]){
    const id=randomUUID();
    return (await store.create(actor,randomUUID(),{...emptySourceFields(kind,kind),id,revision:0,parentId,
      ...(coordinates?{spatial:point(coordinates)}:{}),
      ...(kind==='PROBLEM'?{grade:{system:'Font' as const,value:'6A'}}:{})})).record;
  }
  async function markPending(id:string){
    await pool.query(`UPDATE climbing.records SET state=jsonb_set(state,'{record,review}','"PENDING"') WHERE id=$1`,[id]);
  }
  async function listed(fn:'readable_ids'|'editor_outline_ids'|'editor_readable_ids',id:string){
    const sql=fn==='readable_ids'?'SELECT 1 FROM climbing.readable_ids($1::text[]) WHERE id=$2'
      :fn==='editor_outline_ids'?'SELECT 1 FROM climbing.editor_outline_ids($1::text[]) WHERE id=$2'
      :'SELECT 1 FROM climbing.editor_readable_ids($1::text[]) WHERE id=$2';
    return (await pool.query(sql,[['PUBLIC'],id])).rowCount===1;
  }
  async function audiences(id:string){
    return (await pool.query('SELECT climbing.record_audiences($1) audiences',[id])).rows[0].audiences as string[];
  }
  async function sectorFootprint(id:string,scope:false|'pending'){
    const row=(await pool.query("SELECT state->'record' record FROM climbing.records WHERE id=$1",[id])).rows[0];
    const [outlined]=await sectorOutlines(pool,[ClimbingRecordSchema.parse(row.record)],['PUBLIC'],scope);
    return JSON.stringify(outlined!.spatial.footprint);
  }
  const vote=(climbId:string):CommunityVoteEventV1=>({
    contract:'rocksuite.community-vote.v1',eventId:randomUUID(),climbId,voterId:randomUUID(),revision:1,grade:'6C',quality:2,scale:'FONT',
    operation:'UPSERT',eligibleCompletedAscent:true,consented:true});

  beforeAll(async()=>{
    const url=new URL(connectionString!);
    assertIsolated(url);
    admin=new pg.Pool({connectionString});database='pending_live_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    await applyVersions(pool,1,26);
    await pool.query('UPDATE climbing.contract_activation SET active=true WHERE version=2');
    store=new ClimbingStore(pool);
  },120_000);
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE IF EXISTS ${database}`);await admin.end();}});

  it('applies 001 through 026 on an empty database and leaves no records',async()=>{
    await withDatabase('pending_empty_',async empty=>{
      await applyVersions(empty,1,26);
      expect((await empty.query('SELECT max(version)::int version FROM climbing.migrations')).rows[0].version).toBe(26);
      expect((await empty.query('SELECT count(*)::int n FROM climbing.records')).rows[0].n).toBe(0);
      expect((await empty.query("SELECT 1 FROM pg_indexes WHERE indexname='review_receipts_created'")).rowCount).toBe(1);
    });
  },120_000);

  it('upgrades an accepted record through 026 without rewriting it',async()=>{
    await withDatabase('pending_upgrade_',async upgrade=>{
      await applyVersions(upgrade,1,25);
      const id=randomUUID(),state=newHumanRecord({id,revision:1,...emptySourceFields('REGION','Existing region')});
      await upgrade.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[id,state.record.revision,JSON.stringify(state)]);
      const before=(await upgrade.query('SELECT revision::text,state::text FROM climbing.records WHERE id=$1',[id])).rows[0];
      await applyVersions(upgrade,26,26);
      const after=(await upgrade.query('SELECT revision::text,state::text FROM climbing.records WHERE id=$1',[id])).rows[0];
      expect(after).toEqual(before);
      expect((await upgrade.query('SELECT id FROM climbing.readable_ids($1::text[]) WHERE id=$2',[['PUBLIC'],id])).rowCount).toBe(1);
      expect((await upgrade.query('SELECT max(version)::int version FROM climbing.migrations')).rows[0].version).toBe(26);
    });
  },120_000);

  it('hides a pending record from public reads, keeps the published outline, and refuses its vote',async()=>{
    const region=await make('REGION',null),area=await make('AREA',region.id),sector=await make('SECTOR',area.id);
    const nearA=await make('BOULDER',sector.id,[-9,38.7]),nearB=await make('BOULDER',sector.id,[-9.001,38.701]);
    const published=await sectorFootprint(sector.id,false);
    expect(published).not.toBe('null');
    const far=await make('BOULDER',sector.id,[-9.05,38.75]);
    await markPending(far.id);
    const child=await make('PROBLEM',far.id);
    const pendingClimb=await make('PROBLEM',nearA.id);
    await markPending(pendingClimb.id);
    const acceptedClimb=await make('PROBLEM',nearB.id);

    expect(await listed('readable_ids',far.id)).toBe(false);
    expect(await listed('readable_ids',child.id)).toBe(false);
    expect(await listed('readable_ids',pendingClimb.id)).toBe(false);
    expect(await listed('readable_ids',sector.id)).toBe(true);
    expect(await listed('readable_ids',acceptedClimb.id)).toBe(true);
    expect(await listed('editor_outline_ids',far.id)).toBe(true);
    expect(await listed('editor_outline_ids',child.id)).toBe(true);
    expect(await listed('editor_outline_ids',sector.id)).toBe(true);
    expect(await listed('editor_readable_ids',far.id)).toBe(true);
    expect(await audiences(far.id)).toEqual([]);
    expect(await audiences(child.id)).toEqual([]);
    expect(await audiences(sector.id)).toEqual(['PUBLIC','MEMBERS','PRIVATE']);

    await expect(store.record(far.id,['PUBLIC'])).rejects.toThrow('Record unavailable');
    await expect(store.evidence(far.id,['PUBLIC'])).rejects.toThrow('Record unavailable');
    await expect(store.evidence(pendingClimb.id,['PUBLIC'])).rejects.toThrow('Record unavailable');
    await expect(store.record(child.id,['PUBLIC'])).rejects.toThrow('Record unavailable');
    expect((await store.record(far.id,['PUBLIC'],true)).id).toBe(far.id);
    expect((await store.record(sector.id,['PUBLIC'])).id).toBe(sector.id);
    const viewer=await store.explorer(['PUBLIC'],false),editor=await store.explorer(['PUBLIC'],'live');
    expect(viewer.records.has(far.id)).toBe(false);
    expect(viewer.records.has(child.id)).toBe(false);
    expect(viewer.records.has(sector.id)).toBe(true);
    expect(editor.records.has(far.id)).toBe(true);
    expect(editor.records.has(child.id)).toBe(true);
    const replica=await store.replica('rockdb-community','0',100);
    expect(replica.entries.find(entry=>entry.id===far.id)?.available).toBe(false);
    expect(replica.entries.find(entry=>entry.id===child.id)?.available).toBe(false);
    expect(replica.entries.find(entry=>entry.id===sector.id)?.available).toBe(true);

    expect(await sectorFootprint(sector.id,false)).toBe(published);
    expect(await sectorFootprint(sector.id,'pending')).not.toBe(published);

    await expect(store.communityVote(vote(pendingClimb.id))).rejects.toThrow('Climb unavailable');
    await expect(store.consensusHistory({contract:'rocksuite.consensus-history.v1',eventId:randomUUID(),climbId:pendingClimb.id,
      gradeEverEstablished:true,qualityEverEstablished:false,evidenceReferences:[randomUUID()]})).rejects.toThrow('Climb unavailable');
    expect((await pool.query('SELECT count(*)::int n FROM climbing.community_vote_events WHERE climb_id=$1',[pendingClimb.id])).rows[0].n).toBe(0);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.consensus_history_events WHERE climb_id=$1',[pendingClimb.id])).rows[0].n).toBe(0);
    await store.communityVote(vote(acceptedClimb.id));
    expect((await pool.query('SELECT count(*)::int n FROM climbing.community_vote_events WHERE climb_id=$1',[acceptedClimb.id])).rows[0].n).toBe(1);
  },120_000);
});
