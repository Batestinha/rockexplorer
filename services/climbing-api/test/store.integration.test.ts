import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {ClimbingStore} from '../src/store.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import type {Contribution} from '../../../src/climbing/record-state.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
const suite=connectionString?describe:describe.skip;
suite('climbing database transactions',()=>{
  let admin:pg.Pool,pool:pg.Pool,store:ClimbingStore,database:string;
  const actor={id:'synthetic-editor',decisionId:'synthetic-platform-decision'};
  const record=(id:string,kind:ClimbingRecord['kind']='REGION',parentId:string|null=null)=>ClimbingRecordSchema.parse({
    id,revision:0,kind,parentId,name:'Synthetic place',description:'',visibility:'MEMBERS',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
  });
  beforeAll(async()=>{
    const url=new URL(connectionString!);
    if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('An isolated climbing_test database is required');
    admin=new pg.Pool({connectionString});database='core_test_'+randomUUID().replaceAll('-','');
    await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href});
    await pool.query(await readFile(new URL('../../../db/climbing/001_core.sql',import.meta.url),'utf8'));
    store=new ClimbingStore(pool);
  });
  afterAll(async()=>{await pool?.end();if(admin&&database){await admin.query(`DROP DATABASE ${database}`);await admin.end();}});
  it('commits one immutable acknowledgement and resolves old aliases',async()=>{
    const id=randomUUID(),mutation=randomUUID(),input=record(id);
    const first=await store.create(actor,mutation,input,['legacy:'+id]);
    expect(first.record.id).toBe(id);expect((await store.create(actor,mutation,input,['legacy:'+id])).replayed).toBe(true);
    expect((await store.record('legacy:'+id,['MEMBERS'])).id).toBe(id);
    await expect(store.create(actor,mutation,{...input,name:'Different request'},['legacy:'+id])).rejects.toThrow(/mutation identity/u);
    expect((await pool.query('SELECT count(*)::int n FROM climbing.changes WHERE record_id=$1',[id])).rows[0].n).toBe(1);
  });
  it('serializes concurrent edits instead of silently losing one',async()=>{
    const id=randomUUID();await store.create(actor,randomUUID(),record(id));
    const outcomes=await Promise.allSettled(['One','Two'].map(name=>store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{name},reset:[]})));
    expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(r=>r.status==='rejected')).toHaveLength(1);
    expect((await store.record(id,['MEMBERS'])).revision).toBe(2);
  });
  it('preserves human edits through source replay and withdrawal',async()=>{
    const id=randomUUID(),{id:_id,revision:_revision,...fields}=record(id);
    const claim:Contribution={key:'source:'+id,revision:1,withdrawn:false,fields,claimIds:['evidence']};
    await store.contribution(actor,randomUUID(),id,claim);
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{name:'Human correction'},reset:[]});
    await store.contribution(actor,randomUUID(),id,{...claim,revision:2,fields:{...fields,name:'New source spelling'}});
    expect((await store.record(id,['MEMBERS'])).name).toBe('Human correction');
    await store.contribution(actor,randomUUID(),id,{...claim,revision:3,withdrawn:true});
    await expect(store.record(id,['MEMBERS'])).rejects.toThrow(/unavailable/u);
    expect((await store.record(id,['PRIVATE'])).name).toBe('Human correction');
  });
  it('does not replay formerly visible record contents after access is withdrawn',async()=>{
    const id=randomUUID(),created=await store.create(actor,randomUUID(),{...record(id),visibility:'PUBLIC'});
    await store.edit(actor,id,{mutationId:randomUUID(),expectedRevision:1,patch:{visibility:'PRIVATE',description:'Private correction'},reset:[]});
    const feed=await store.changes(['PUBLIC'],String(BigInt(created.sequence)-1n));
    const own=feed.changes.filter(change=>change.id===id);expect(own.length).toBeGreaterThan(0);
    expect(own.every(change=>change.record===null&&change.learning===null)).toBe(true);
    expect(JSON.stringify(feed)).not.toContain('Private correction');
  });
  it('rolls back orphan references and alias collisions atomically',async()=>{
    const existing=randomUUID();await store.create(actor,randomUUID(),record(existing),['occupied']);
    const id=randomUUID();await expect(store.create(actor,randomUUID(),record(id),['occupied'])).rejects.toThrow(/another record/u);
    await expect(store.record(id,['MEMBERS'])).rejects.toThrow(/unavailable/u);
    await expect(store.create(actor,randomUUID(),record(randomUUID(),'BOULDER','missing-sector'))).rejects.toThrow(/relationship/u);
  });
  it('checks the existing children when a parent changes kind',async()=>{
    const region=randomUUID(),area=randomUUID();await store.create(actor,randomUUID(),record(region));
    await store.create(actor,randomUUID(),record(area,'AREA',region));
    await expect(store.edit(actor,region,{mutationId:randomUUID(),expectedRevision:1,patch:{kind:'PARKING'},reset:[]})).rejects.toThrow(/children/u);
    expect((await store.record(region,['MEMBERS'])).kind).toBe('REGION');
  });
});
