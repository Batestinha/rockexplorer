import {currentTestSchema} from './test-migrations.js';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import pg from 'pg';
import {SourceFactLedger,type DeliveryAuthority,type SourceProjection} from '../src/source-ledger.js';
import {ClimbingStore} from '../src/store.js';
import {canonicalHash} from '../src/canonical-hash.js';
import {ClimbingRecordSchema} from '../../../src/climbing/model.js';
import {reviewedFactHashInput,type ReviewedFactRevisionV1,type ReviewedFactsEnvelope} from '../../../src/climbing/spatial-observations.js';
import {sourceSubjectPlace} from '../../../src/source-subject.js';
import {sourcePayload} from './source-fixtures.js';
import {newSourceRecord} from '../../../src/climbing/record-state.js';
import {installBackfill,type ClimbingSnapshot} from '../src/backfill.js';
import {compareSourceHistory} from '../src/source-import.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
const suite=connectionString?describe:describe.skip;
const rehash=(fact:ReviewedFactRevisionV1)=>{fact.factSha256=canonicalHash(reviewedFactHashInput(fact));fact.approval.factSha256=fact.factSha256;return fact;};
function payload(){const p=sourcePayload();p.facts[0]!.subjectKind='region';rehash(p.facts[0]!);return p;}
function authority(p:ReviewedFactsEnvelope):DeliveryAuthority{
  const authorizationId=randomUUID();return {kind:'HUMAN',authorizationId,actor:{id:p.submittedByUserId,decisionId:authorizationId},
    recheck:async()=>({evidenceSha256:'a'.repeat(64),sources:[{sourceDocumentId:p.sourceDocumentId,sha256:p.sourceSha256}]})};
}
function successor(p:ReviewedFactsEnvelope,value:unknown){
  const next=structuredClone(p),old=next.facts[0]!;next.idempotencyKey=randomUUID();
  old.previousRevisionId=old.revisionId;old.revisionId=randomUUID();old.revision++;old.value=value;rehash(old);return next;
}
suite('atomic source intake',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string,ledger:SourceFactLedger,project:SourceProjection;
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated synthetic database required');
    admin=new pg.Pool({connectionString});database='source_test_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href});store=new ClimbingStore(pool);
    await pool.query('CREATE EXTENSION postgis');
    for(const file of ['001_core.sql','002_backfill.sql','003_read_scope.sql','004_projection_scope.sql','005_source_ledger.sql','006_editor_archive.sql','007_editor_evidence.sql','008_grouping.sql','009_media_providers.sql','010_container_levels.sql','011_import_findings.sql','012_reference_trigger_paths.sql','013_outline_reconciler.sql','014_approach_terminals.sql','015_roped_climbing.sql','016_climbing_facilities.sql','017_public_records.sql'])
      await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));
    await currentTestSchema(pool);
    // Exercise the actual owner transaction and record writer. This small
    // projection isolates atomicity from source-tree grouping tests.
    project=async(client,{payload:p,subjects,actor})=>{
      const inputs=[];
      for(const subject of subjects){
        const rows=(await client.query(`SELECT sequence,fact FROM climbing.current_source_facts
          WHERE source_system=$1 AND source_id=$2 AND source_subject_id=$3 ORDER BY sequence`,[p.sourceSystem,p.sourceId,subject])).rows;
        const facts=rows.map(r=>({sequence:Number(r.sequence),...r.fact})),resolved=sourceSubjectPlace(facts),id=p.sourceId+':'+subject;
        const record=ClimbingRecordSchema.parse({id,revision:0,kind:'REGION',name:resolved.name,description:'',parentId:null,
          visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
          spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
          sources:[{sourceId:p.sourceId,subjectId:subject}],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
        const {id:_id,revision:_revision,...fields}=record;
        inputs.push({id,aliases:['source:'+id],contribution:{key:'source:'+id,revision:Math.max(...facts.map(f=>f.sequence)),
          withdrawn:facts.every(f=>f.operation==='retract'),fields,claimIds:facts.map(f=>f.revisionId)}});
      }
      await store.projectSources(client,actor,p.idempotencyKey,inputs);
    };
    ledger=new SourceFactLedger(pool,project);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('restores exact predecessor history and accepts the next revision without inventing an initial fact',async()=>{
    const first=payload(),second=successor(first,'Retained revision two'),id=first.sourceId+':'+first.facts[0]!.sourceSubjectId;
    const fields={kind:'REGION' as const,name:'Retained revision two',description:'',parentId:null,visibility:'PUBLIC' as const,
      stage:'DEVELOPMENT_ADVANCED' as const,generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN' as const,horizontalUncertaintyMetres:null,evidenceIds:[]},
      sources:[{sourceId:first.sourceId,subjectId:first.facts[0]!.sourceSubjectId}],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
    const facts=[first.facts[0]!,second.facts[0]!].map((fact,i)=>({source_system:first.sourceSystem,source_id:first.sourceId,observation_id:fact.observationId,
      revision_id:fact.revisionId,revision:fact.revision,previous_revision_id:fact.previousRevisionId,source_subject_id:fact.sourceSubjectId,
      field:fact.field,scanner_derived:false,fact_sha256:fact.factSha256,fact,sequence:40+i,received_at:new Date().toISOString()}));
    const rows=[...facts.map(row=>({id:'facts:'+first.sourceId+':'+row.revision_id,payload:row})),
      {id:'heads:'+first.sourceId+':'+second.facts[0]!.observationId,payload:{source_system:first.sourceSystem,source_id:first.sourceId,
        observation_id:second.facts[0]!.observationId,revision_id:second.facts[0]!.revisionId}}];
    const originals=rows.map(row=>{const payload={type:row.id.startsWith('facts:')?'facts':'heads',data:row.payload};
      return {...row,payload,origin:'rockdb' as const,revision:'1',sha256:canonicalHash(payload)};});
    const snapshot:ClimbingSnapshot={snapshotId:randomUUID(),capturedAt:new Date().toISOString(),
      origins:[{application:'rockdb',watermark:'synthetic-history',recordCount:3,exportSha256:canonicalHash([...originals].sort((a,b)=>a.id<b.id?-1:1))}],
      entries:[{state:newSourceRecord(id,{key:'source:'+id,revision:41,withdrawn:false,fields,claimIds:[second.facts[0]!.revisionId]}),
        aliases:[id,'source:'+id],originals,derivedFrom:[]}],supportingOriginals:[]};
    await installBackfill(pool,snapshot,canonicalHash(snapshot));
    expect((await pool.query('SELECT receipt FROM climbing.source_imports WHERE snapshot_id=$1',[snapshot.snapshotId])).rows[0].receipt)
      .toMatchObject({revisions:2,heads:1,through:41});
    const client=await pool.connect();try{expect(await compareSourceHistory(client,snapshot.snapshotId)).toMatchObject({revisions:2,heads:1,through:41});}finally{client.release();}
    const third=successor(second,'Current revision three'),receipt=await ledger.receive(third,authority(third));
    expect(receipt.through).toBe(42);expect((await store.record(id,['MEMBERS'])).name).toBe('Current revision three');
  });
  it('commits one receipt, source revision, record history and alias under concurrent replay',async()=>{
    const p=payload(),a=authority(p),id=p.sourceId+':'+p.facts[0]!.sourceSubjectId;
    const results=await Promise.all([ledger.receive(p,a),ledger.receive(p,a)]);expect(results[0]).toEqual(results[1]);
    expect((await store.record('source:'+id,['MEMBERS'])).name).toBe('Named boulder');
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE record_id=$1',[id])).rows[0].n).toBe(1);
    const altered=structuredClone(p);altered.facts[0]!.value='Different';rehash(altered.facts[0]!);
    await expect(ledger.receive(altered,authority(altered))).rejects.toMatchObject({code:'delivery_idempotency_conflict'});
    await expect(pool.query('UPDATE climbing.source_revisions SET received_at=clock_timestamp() WHERE source_id=$1',[p.sourceId])).rejects.toThrow(/immutable/u);
  });
  it('rolls back canonical writes, facts and acknowledgement if any projection fails',async()=>{
    const p=payload();
    const failing=new SourceFactLedger(pool,async(client,input)=>{await project(client,input);throw Error('Synthetic projection failure');});
    await expect(failing.receive(p,authority(p))).rejects.toThrow('Synthetic projection failure');
    for(const table of ['source_revisions','source_heads','source_deliveries'])
      expect((await pool.query('SELECT count(*)::int n FROM climbing.'+table+' WHERE source_id=$1',[p.sourceId])).rows[0].n).toBe(0);
    await expect(store.record(p.sourceId+':'+p.facts[0]!.sourceSubjectId,['MEMBERS'])).rejects.toThrow(/unavailable/u);
  });
  it('checks current authority after acquiring the write lock, including a replay',async()=>{
    const p=payload(),a=authority(p);await ledger.receive(p,a);
    a.recheck=async()=>{throw Error('Synthetic approval revoked');};
    await expect(ledger.receive(p,a)).rejects.toThrow('Synthetic approval revoked');
    expect((await pool.query('SELECT count(*)::int n FROM climbing.source_deliveries WHERE source_id=$1',[p.sourceId])).rows[0].n).toBe(1);
  });
  it('accepts a chained delivery in reverse order while retaining an editor correction',async()=>{
    const first=payload();await ledger.receive(first,authority(first));
    const id=first.sourceId+':'+first.facts[0]!.sourceSubjectId;
    await store.edit({id:first.submittedByUserId,decisionId:'synthetic-edit'},id,{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Editor correction'},reset:[]});
    const second=successor(first,'Source revision two'),third=successor(second,'Source revision three');
    third.facts.push(second.facts[0]!);await ledger.receive(third,authority(third));
    expect((await store.record(id,['MEMBERS'])).name).toBe('Editor correction');
    expect((await pool.query('SELECT revision FROM climbing.current_source_facts WHERE source_id=$1',[first.sourceId])).rows[0].revision).toBe('3');
    const missing=successor(third,'Skipped');missing.facts=[missing.facts[0]!];missing.facts[0]!.revision++;rehash(missing.facts[0]!);
    await expect(ledger.receive(missing,authority(missing))).rejects.toMatchObject({code:'fact_predecessor_missing'});
  });
  it('refuses a delivery whose predecessor has not arrived before the write lock and proof recheck',async()=>{
    const first=payload();await ledger.receive(first,authority(first));
    const missing=successor(successor(first,'Revision two'),'Revision three');missing.facts=[missing.facts[0]!];
    let rechecked=0;const a=authority(missing),recheck=a.recheck;a.recheck=async()=>{rechecked++;return recheck();};
    await expect(ledger.receive(missing,a)).rejects.toMatchObject({code:'fact_predecessor_missing'});
    expect(rechecked).toBe(0);
    // Its predecessor in the same delivery is not missing.
    const second=successor(first,'Revision two'),third=successor(second,'Revision three');third.facts.push(second.facts[0]!);
    const b=authority(third);let accepted=0;const bRecheck=b.recheck;b.recheck=async()=>{accepted++;return bRecheck();};
    await ledger.receive(third,b);expect(accepted).toBe(1);
  });
  it('rejects unknown ancestry, lineage erasure and changed observation identity',async()=>{
    const first=payload();first.facts[0]!.derivation.scannerDerived=true;rehash(first.facts[0]!);await ledger.receive(first,authority(first));
    const erased=successor(first,'No lineage');erased.facts[0]!.derivation.scannerDerived=false;rehash(erased.facts[0]!);
    await expect(ledger.receive(erased,authority(erased))).rejects.toMatchObject({code:'fact_lineage_conflict'});
    const moved=successor(first,'Another object');moved.facts[0]!.sourceSubjectId='another';rehash(moved.facts[0]!);
    await expect(ledger.receive(moved,authority(moved))).rejects.toMatchObject({code:'fact_identity_conflict'});
    const unknown=payload();unknown.facts[0]!.derivation.inputs=[{sourceSystem:'CLIMBING_INGEST',sourceId:randomUUID(),observationId:'unknown',revisionId:randomUUID()}];rehash(unknown.facts[0]!);
    await expect(ledger.receive(unknown,authority(unknown))).rejects.toMatchObject({code:'fact_lineage_unavailable'});
  });
  it('keeps automatic delivery audit distinct from the person named by a legacy envelope',async()=>{
    const p=payload();p.facts[0]!.approval.kind='system_derivation';
    await expect(ledger.receive(p,authority(p))).rejects.toMatchObject({code:'delivery_actor_mismatch'});
    const a=authority(p);a.kind='SYSTEM';a.actor.id='service:rockingest';await ledger.receive(p,a);
    expect((await pool.query('SELECT actor,authority FROM climbing.source_deliveries WHERE source_id=$1',[p.sourceId])).rows[0]).toEqual({actor:'service:rockingest',authority:'SYSTEM'});
  });
  it('checks the complete staged graph and emits descendant withdrawals in the same transaction',async()=>{
    const p=payload(),parent=randomUUID(),child=randomUUID();
    const fields=(kind:'REGION'|'AREA',parentId:string|null)=>({kind,parentId,name:'Synthetic',description:'',visibility:'PUBLIC' as const,stage:'DEVELOPMENT_ADVANCED' as const,generated:false,
      spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN' as const,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
    const inputs=[{id:child,aliases:[],contribution:{key:'child-source',revision:1,withdrawn:false,fields:fields('AREA',parent),claimIds:[]}},
      {id:parent,aliases:[],contribution:{key:'parent-source',revision:1,withdrawn:false,fields:fields('REGION',null),claimIds:[]}}];
    const batch=new SourceFactLedger(pool,(client,{actor,payload})=>store.projectSources(client,actor,payload.idempotencyKey,inputs));
    await batch.receive(p,authority(p));expect((await store.record(child,['PUBLIC'])).parentId).toBe(parent);
    const before=(await store.changes(['PUBLIC'],'0')).next;
    const next=successor(p,'Next');
    const hiding=new SourceFactLedger(pool,(client,{actor,payload})=>store.projectSources(client,actor,payload.idempotencyKey,
      [{...inputs[1]!,contribution:{...inputs[1]!.contribution,revision:2,fields:{...inputs[1]!.contribution.fields,stage:'ARCHIVED'}}}]));
    await hiding.receive(next,authority(next));
    expect((await store.changes(['PUBLIC'],before)).changes).toContainEqual(expect.objectContaining({id:child,record:null}));
  });
});
