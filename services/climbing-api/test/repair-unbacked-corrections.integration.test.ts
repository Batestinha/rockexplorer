import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {repairUnbackedCorrections} from '../src/repair-unbacked-corrections.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import {resolveRecordState,type RecordState} from '../../../src/climbing/record-state.js';

// Baía do Mexilhoeiro, 2026-11-10: a parking guessed from a sketch, frozen as a correction by the 11-06 migration,
// outlived the source repair that withdrew the guess. Only corrections no person made are dropped.
const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('unbacked spatial corrections',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-editor',decisionId:'synthetic-decision'};
  const record=(kind:ClimbingRecord['kind'],parentId:string|null,id=randomUUID()):ClimbingRecord=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId,name:'Fixture '+kind,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  const region=randomUUID(),area=randomUUID();
  const garden=(by:string)=>{
    const id=randomUUID(),base=record('PARKING',area,id),{id:_i,revision:_r,...fields}=base;
    const spatial={point:{type:'Point' as const,coordinates:[-8.9,38.4] as [number,number]},footprint:null,precision:'PRECISE' as const,horizontalUncertaintyMetres:10,evidenceIds:[]};
    const state:RecordState={record:{...base,revision:1},createdByHuman:false,
      contributions:[{key:'source:'+id,revision:2,withdrawn:false,fields:{...fields,visibility:'PRIVATE'},claimIds:[]}],corrections:{spatial,visibility:'PUBLIC'}};
    state.record=resolveRecordState({...state,record:{...state.record,revision:0}});
    return {id,state,by};
  };
  const insert=async({id,state,by}:ReturnType<typeof garden>)=>{
    await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)',[id,state.record.revision,JSON.stringify(state)]);
    await pool.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state) VALUES($1,$2,'EDIT',$3,'d',$4,$5)`,
      [id,state.record.revision,by,randomUUID(),JSON.stringify(state)]);
    await pool.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$1)',[id]);
  };
  let frozen:ReturnType<typeof garden>,person:ReturnType<typeof garden>;
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='unbacked_corrections_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql',
      '007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql',
      '012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    await currentTestSchema(pool);store=new ClimbingStore(pool);
    await store.create(actor,randomUUID(),record('REGION',null,region));await store.create(actor,randomUUID(),record('AREA',region,area));
    frozen=garden('migration:climbing-core');person=garden('user:7f1c');
    await insert(frozen);await insert(person);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});

  it('previews only the migration-frozen position, and writes nothing',async()=>{
    const before=(await pool.query('SELECT count(*)::int n FROM climbing.changes')).rows[0].n;
    const preview=await repairUnbackedCorrections(pool,'preview',randomUUID());
    expect(preview.records.map(r=>r.id)).toEqual([frozen.id]);
    expect(preview.records[0]).toMatchObject({correctedBy:'migration:climbing-core',after:{precision:'UNKNOWN',point:null}});
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes')).rows[0].n).toBe(before);
  });
  it('drops that correction so the record resolves from its source again, and keeps the person\'s',async()=>{
    const mutation=randomUUID();
    expect((await repairUnbackedCorrections(pool,'apply',mutation)).count).toBe(1);
    const state=async(id:string)=>(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[id])).rows[0].state as RecordState;
    const repaired=await state(frozen.id);
    expect(repaired.corrections.spatial).toBeUndefined();expect(repaired.record.spatial.point).toBeNull();
    expect((await state(person.id)).corrections.spatial?.point).not.toBeNull();
    expect((await repairUnbackedCorrections(pool,'preview',randomUUID())).count).toBe(0);
  });
});
