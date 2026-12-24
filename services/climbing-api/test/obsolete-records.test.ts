import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {climbObsoleteMutationId,obsoleteRecordsEnabled,planObsoleteRecords,startObsoleteRecords} from '../src/obsolete-records.js';
import {contribute,newHumanRecord,newSourceRecord,type Contribution,type RecordState} from '../../../src/climbing/record-state.js';
import {ClimbingRecordSchema} from '../../../src/climbing/model.js';
import {emptySourceFields} from '../src/source-record.js';

const source='1a830d69-7f0b-40c1-b1ce-0aecfb5bd36f';
const legacy=(kind:'PARKING'|'APPROACH'|'SECTOR'='PARKING'):Contribution=>({key:`climbing_ingest:${source}:${randomUUID()}`,revision:1,withdrawn:false,
  fields:{...emptySourceFields(kind,'Place P2'),...(kind==='APPROACH'?{sectorId:randomUUID()}:{}),sources:[{sourceId:source,subjectId:randomUUID()}]},claimIds:[]});
const states=(...entries:RecordState[])=>new Map(entries.map(s=>[s.record.id,s]));

describe('the obsolete-records pass (LEGACY_PIPELINE)',()=>{
  it('marks what only the retired pipeline holds, including person-edited records, and nothing else',()=>{
    const p2=newSourceRecord(randomUUID(),legacy()),edited={...newSourceRecord(randomUUID(),legacy('SECTOR')),corrections:{description:'Corrected by a person'}};
    const used=newSourceRecord(randomUUID(),legacy('APPROACH'));
    const person=newHumanRecord(ClimbingRecordSchema.parse({id:randomUUID(),revision:0,...emptySourceFields('PARKING','Mine')}));
    const delivered=contribute(newSourceRecord(randomUUID(),legacy()),{...legacy(),key:`rocksuite:${randomUUID()}:x`});
    const plan=planObsoleteRecords(states(p2,edited,used,person,delivered),new Set([used.record.id]),'2026-11-19T22:00:00.000Z');
    expect([...plan.changed.keys()].sort()).toEqual([p2.record.id,edited.record.id].sort());
    for(const state of plan.changed.values()){
      expect(state.record.obsolete).toEqual({reason:'LEGACY_PIPELINE',since:'2026-11-19T22:00:00.000Z',sourceIds:[source]});
      expect(state.record.stage).not.toBe('ARCHIVED');
    }
    expect(plan.changed.get(p2.record.id)!.record.revision).toBe(p2.record.revision+1);
    expect(plan.entries.map(e=>e.change)).toEqual(['MARKED','MARKED']);
  });
  it('is idempotent, keeps the first date, and clears the mark when a delivery starts using the record',()=>{
    const p2=newSourceRecord(randomUUID(),legacy());
    const marked=planObsoleteRecords(states(p2),new Set(),'2026-11-19T22:00:00.000Z').changed.get(p2.record.id)!;
    expect(planObsoleteRecords(states(marked),new Set(),'2026-11-20T09:00:00.000Z').changed.size).toBe(0);
    const cleared=planObsoleteRecords(states(marked),new Set([p2.record.id]),'2026-11-20T09:00:00.000Z');
    expect(cleared.entries).toEqual([expect.objectContaining({id:p2.record.id,change:'CLEARED'})]);
    const after=cleared.changed.get(p2.record.id)!;
    expect(after.record.obsolete).toBeUndefined();expect(after.derivations).toBeUndefined();
  });
  it('clears an archived record\'s mark: it is retired, no longer obsolete',()=>{
    const p2=newSourceRecord(randomUUID(),legacy());
    const marked=planObsoleteRecords(states(p2),new Set(),'2026-11-19T22:00:00.000Z').changed.get(p2.record.id)!;
    const archived={...marked,record:{...marked.record,stage:'ARCHIVED' as const}};
    expect(planObsoleteRecords(states(archived),new Set(),'2026-11-20T09:00:00.000Z').entries.map(e=>e.change)).toEqual(['CLEARED']);
  });
});

describe('obsolete records configuration and identities',()=>{
  it('stays off unless the flip check is named, and refuses anything else',()=>{
    expect(obsoleteRecordsEnabled({})).toBe(false);expect(obsoleteRecordsEnabled({CLIMBING_OBSOLETE_RECORDS:'off'})).toBe(false);
    expect(obsoleteRecordsEnabled({CLIMBING_OBSOLETE_RECORDS:'on:readers-checked:sidecar-032a79@2026-11-20'})).toBe(true);
    for(const value of ['on','true','on:readers-checked:'])expect(()=>obsoleteRecordsEnabled({CLIMBING_OBSOLETE_RECORDS:value})).toThrow();
  });
  it('gives each (source, climb, generation) one stable mutation identity',()=>{
    const a=climbObsoleteMutationId(source,'climb','g1');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(climbObsoleteMutationId(source,'climb','g1')).toBe(a);
    expect(new Set([a,climbObsoleteMutationId(source,'climb','g2'),climbObsoleteMutationId(source,'other','g1')]).size).toBe(3);
  });
  it('runs after start-up, then only when something was written, and survives a failing pass',async()=>{
    vi.useFakeTimers();
    try{
      let sequence=1;const pool={query:vi.fn(async()=>({rows:[{value:String(sequence)}]}))};
      const runs:string[]=[],errors:unknown[]=[];
      const store={obsoleteRecords:vi.fn(async()=>{runs.push('pass');if(runs.length===2)throw Error('database restarting');return {mutationId:null,through:String(sequence),entries:[]};})};
      const schedule=startObsoleteRecords(pool as never,store,{initialDelayMs:10,intervalMs:100,onPass:()=>undefined,onError:error=>errors.push(error)});
      await vi.advanceTimersByTimeAsync(10);expect(runs).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100);expect(runs).toHaveLength(1);
      sequence=2;await vi.advanceTimersByTimeAsync(100);expect(runs).toHaveLength(2);expect(errors).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100);expect(runs).toHaveLength(3);
      schedule.stop();await vi.advanceTimersByTimeAsync(1000);expect(runs).toHaveLength(3);
    }finally{vi.useRealTimers();}
  });
});

describe('guide index context',()=>{
  it('uses the live ancestry only while a guide climb is present',()=>{
    const parent=newSourceRecord(randomUUID(),legacy('SECTOR'));
    const other=newSourceRecord(randomUUID(),legacy('SECTOR'));
    const leaf=newSourceRecord(randomUUID(),legacy());
    const key='guide_index:'+leaf.record.id;
    const guide:RecordState={...leaf,record:{...leaf.record,kind:'PROBLEM',parentId:parent.record.id},
      contributions:[{...legacy(),key}]};
    const run=(s:RecordState)=>planObsoleteRecords(states(s,parent,other),new Set(),'2026-12-24T10:00:00.000Z').changed;
    expect(run(guide).has(parent.record.id)).toBe(false);
    expect(run(guide).has(other.record.id)).toBe(true);
    expect(run({...guide,record:{...guide.record,parentId:other.record.id}}).has(parent.record.id)).toBe(true);
    expect(run({...guide,record:{...guide.record,stage:'ARCHIVED'}}).has(parent.record.id)).toBe(true);
    expect(run({...guide,contributions:guide.contributions.map(c=>({...c,withdrawn:true}))}).has(parent.record.id)).toBe(true);
    expect(run({...guide,reviewHold:{requestId:randomUUID()}}).has(parent.record.id)).toBe(true);
  });
});
