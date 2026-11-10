import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {refreshGrades} from '../src/refresh-grades.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import {RecordStateSchema,resolveRecordState} from '../../../src/climbing/record-state.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('stored grades are republished as Font',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-grade-editor',decisionId:'synthetic-decision'};
  const record=(kind:ClimbingRecord['kind'],parentId:string|null,grade:ClimbingRecord['grade']=null):ClimbingRecord=>ClimbingRecordSchema.parse({
    id:randomUUID(),revision:0,kind,parentId,name:'Grade fixture',description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:kind==='BOULDER'?{type:'Point',coordinates:[-8,40]}:null,footprint:null,precision:kind==='BOULDER'?'APPROXIMATE':'UNKNOWN',
      horizontalUncertaintyMetres:kind==='BOULDER'?10:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
  const create=async(r:ClimbingRecord)=>{await store.create(actor,randomUUID(),r);return r.id;};
  beforeAll(async()=>{
    const url=new URL(connectionString!);if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated test database required');
    admin=new pg.Pool({connectionString});database='grades_test_'+randomUUID().replaceAll('-','');await admin.query(`CREATE DATABASE ${database}`);
    url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href,options:'-c jit=off'});await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql','012_reference_trigger_paths.sql','013_outline_reconciler.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    store=new ClimbingStore(pool);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('writes exactly what resolving each record gives, once, keeping what was printed in the evidence',async()=>{
    const region=await create(record('REGION',null)),area=await create(record('AREA',region)),sector=await create(record('SECTOR',area));
    const boulder=await create(record('BOULDER',sector));
    const printed=[{system:'UNSPECIFIED',value:'6b/c'},{system:'Font',value:'7a+'},{system:'UNSPECIFIED',value:'V4'},{system:'UNSPECIFIED',value:'A1'}];
    const ids=[];for(const grade of printed)ids.push(await create(record('PROBLEM',boulder,grade)));
    // Records stored before the rule hold the grade as printed.
    for(const [i,id] of ids.entries())await pool.query("UPDATE climbing.records SET state=jsonb_set(state,'{record,grade}',$2::jsonb) WHERE id=$1",[id,JSON.stringify(printed[i])]);
    const before=new Map((await pool.query('SELECT id,state FROM climbing.records WHERE id=ANY($1)',[ids])).rows.map(r=>[r.id,r.state]));
    const mutation=randomUUID(),first=await refreshGrades(pool,mutation),again=await refreshGrades(pool,mutation);
    expect(first.grades).toBe(3);expect(again).toEqual({...first,replayed:true});
    const after=new Map((await pool.query('SELECT id,state FROM climbing.records WHERE id=ANY($1)',[ids])).rows.map(r=>[r.id,r.state]));
    expect(ids.map(id=>after.get(id).record.grade)).toEqual([{system:'Font',value:'6B/C'},{system:'Font',value:'7A+'},{system:'Font',value:'6B'},{system:'UNSPECIFIED',value:'A1'}]);
    for(const id of ids){const state=RecordStateSchema.parse(after.get(id));
      expect(resolveRecordState(state).grade).toEqual(state.record.grade);
      expect(after.get(id).corrections).toEqual(before.get(id).corrections);}
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE mutation_id=$1',[mutation])).rows[0].n).toBe(3);
    expect((await refreshGrades(pool,randomUUID())).grades).toBe(0);
  });
});
