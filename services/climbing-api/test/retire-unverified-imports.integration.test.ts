import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {currentTestSchema} from './test-migrations.js';
import {emptySourceFields} from '../src/source-record.js';
import {retireUnverifiedImports} from '../src/retire-unverified-imports.js';
import {newSourceRecord,type RecordState} from '../../../dist/climbing/record-state.js';
import type {ClimbingRecord,RecordFields} from '../../../dist/climbing/model.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('retiring the older pipeline\'s unverified imports',()=>{
  let admin:pg.Pool,pool:pg.Pool,database:string;
  const source=randomUUID();
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated test database required');
    admin=new pg.Pool({connectionString});database='retire_imports_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;
    pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
    await currentTestSchema(pool);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  const legacy=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<RecordFields>={}):RecordState=>
    newSourceRecord(id,{key:`climbing_ingest:${source}:${id}`,revision:1,withdrawn:false,
      fields:{...emptySourceFields(kind,id),parentId,sources:[{sourceId:source,subjectId:randomUUID()}],...extra},claimIds:[]});
  const insert=async(state:RecordState)=>{
    const stored={...state,record:{...state.record,revision:1}};
    await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[state.record.id,stored]);
    await pool.query("INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state) VALUES($1,1,'CREATE','synthetic','synthetic',$2,$3)",
      [state.record.id,randomUUID(),stored]);
  };
  const footprint=async()=>(await pool.query(`SELECT (SELECT count(*) FROM climbing.changes)::int changes,(SELECT count(*) FROM climbing.mutations)::int mutations,
    (SELECT sum(revision) FROM climbing.records)::int revisions`)).rows[0];
  it('previews without writing, applies only the reviewed plan, records it once and replays it',async()=>{
    for(const state of [legacy('r-region','REGION',null),legacy('r-area','AREA','r-region'),legacy('r-sector','SECTOR','r-area'),
      legacy('r-rock','BOULDER','r-sector'),legacy('r-climb','PROBLEM','r-rock',{climb:{schemaVersion:1,sectorId:'r-sector',areaId:'r-area',
        regionId:'r-region',rockId:'r-rock',routeId:null,ownership:'ROCK',omissions:[],drawings:[]}})])await insert(state);
    const before=await footprint(),mutation=randomUUID();
    const preview=await retireUnverifiedImports(pool,mutation);
    expect(preview).toMatchObject({applied:false,replayed:false,writes:{readOnly:true,transactionId:null}});
    expect(preview.bySource[source]).toMatchObject({climbsHeld:1,containersReleased:4});
    expect(await footprint()).toEqual(before);
    await expect(retireUnverifiedImports(pool,mutation,'0'.repeat(64))).rejects.toThrow('snapshot changed');
    expect(await footprint()).toEqual(before);
    const applied=await retireUnverifiedImports(pool,mutation,preview.planSha256);
    expect(applied).toMatchObject({applied:true,planSha256:preview.planSha256});
    const climb=(await pool.query("SELECT state FROM climbing.records WHERE id='r-climb'")).rows[0].state;
    expect(climb.record.stage).toBe('ARCHIVED');expect(climb.pendingCompletion.requestId).toBe(mutation);
    expect((await pool.query("SELECT count(*)::int n FROM climbing.records WHERE id LIKE 'r-%' AND state#>>'{record,stage}'='ARCHIVED'")).rows[0].n).toBe(5);
    expect(await retireUnverifiedImports(pool,mutation)).toMatchObject({replayed:true,planSha256:preview.planSha256});
    // Nothing is left for a new mutation to do.
    expect((await retireUnverifiedImports(pool,randomUUID())).entries).toEqual([]);
  });
});
