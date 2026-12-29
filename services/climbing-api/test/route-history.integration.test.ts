import {it,expect} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {currentTestSchema} from './test-migrations.js';
import {emptySourceFields} from '../src/source-record.js';
import * as core from '../../../src/climbing/record-state.js';
import {revise,stageSQL} from '../../../ops/climbing/guide-revision.mjs';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
it.skipIf(!connectionString)('projects a committed historical route immediately, with exact rollback and immutable past',async()=>{
  const url=new URL(connectionString!);
  if(url.hostname!=='127.0.0.1'||url.pathname!=='/climbing_test')throw Error('Isolated fixture required');
  const admin=new pg.Pool({connectionString}),name='history_'+randomUUID().replaceAll('-','');
  await admin.query('CREATE DATABASE '+name);
  url.pathname='/'+name;
  const pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
  try{
    await pool.query('CREATE EXTENSION postgis');
    await currentTestSchemaAfterCore(pool);
    const store=new ClimbingStore(pool),id=randomUUID(),sourceId=randomUUID(),subjectId=randomUUID();
    const regionId=randomUUID(),areaId=randomUUID(),sectorId=randomUUID(),request=randomUUID();
    const sources=[{guide:'Fixture',sourceId,subjectId}],assessment='a'.repeat(64);
    const client=await pool.connect();
    try{
      const graph=new Map<string,core.RecordState>();
      for(const [kind,key,parentId] of [['REGION',regionId,null],['AREA',areaId,regionId],['SECTOR',sectorId,areaId],['ROUTE',id,sectorId]] as const){
        const fields={...emptySourceFields(kind,kind),parentId,sources};
        if(kind==='ROUTE')fields.climb={schemaVersion:1,sectorId,areaId,regionId,ownership:'SECTOR',rockId:null,routeId:null,
          drawings:[],omissions:[],locationHint:{description:'Fixture',evidenceIds:[assessment]},
          processing:['location','photograph','line','access','container_maps'].map(element=>({element,status:'PENDING',key:element,reason:'fixture'}))} as NonNullable<typeof fields.climb>;
        graph.set(key,core.newSourceRecord(key,{key:'guide_index:'+key,revision:1,withdrawn:false,claimIds:[assessment],fields}));
      }
      const actor={id:'service:rockingest',decisionId:randomUUID()};
      await client.query('BEGIN');
      await store['persistGraph'](client,actor,randomUUID(),new Map(),graph,new Map(),'CREATE');
      await client.query('COMMIT');
      expect((await store.explorer(['PUBLIC'])).item(id)?.details.routeHistory).toBeUndefined();
      const value={parent:{id:sectorId,revision:1},reason:'Fixture',sectorRevision:1,status:'DESTROYED',subjectId};
      const finding=createHash('sha256').update(core.canonicalValue([assessment,value])).digest('hex');
      const p={operation:'AMEND',original:'c'.repeat(64),guide:'Fixture',sourceId,request,
        plan:{subject:'routeHistory',sectorId,actions:[{recordId:id,revision:1,decision:'correct',finding}]},
        edits:[{field:'routeHistory',value,assessment,finding}]};
      for(const phase of ['ROLLBACK','COMMIT']){
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
        const current=await store['loadGraph'](client);
        expect((await client.query(stageSQL,[[id]])).rows).toEqual([]);
        const changes=revise(current,p,core);
        await store['persistGraph'](client,actor,request,current,changes,new Map(),'EDIT');
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        expect((await client.query('SELECT state FROM climbing.changes WHERE mutation_id=$1',[request])).rows).toEqual([{state:changes.get(id)}]);
        await client.query(phase);
        const index=await store.explorer(['PUBLIC']);
        expect(index.item(id)?.details.routeHistory).toEqual(phase==='ROLLBACK'?undefined:{status:'DESTROYED',guide:'Fixture',reason:'Fixture'});
      }
      expect((await client.query("SELECT revision,state ? 'routeHistory' AS historical FROM climbing.changes WHERE record_id=$1 ORDER BY revision",[id])).rows.map(r=>r.historical)).toEqual([false,true]);
    }finally{await client.query('ROLLBACK');client.release();}
  }finally{await pool.end();await admin.query('DROP DATABASE '+name);await admin.end();}
},30000);
async function currentTestSchemaAfterCore(pool:pg.Pool){
  await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
  await currentTestSchema(pool);
}
