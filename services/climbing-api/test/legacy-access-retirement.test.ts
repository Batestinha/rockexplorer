import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {newSourceRecord,type Contribution,type RecordState} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';
import {legacyAccessRefusal} from '../src/legacy-access-retirement.js';

const source=randomUUID(),sector=randomUUID();
const legacy=(kind:'PARKING'|'APPROACH',extra:Record<string,unknown>={}):RecordState=>{
  const id=randomUUID();
  return newSourceRecord(id,{key:'source_access:'+'a'.repeat(63)+kind.length,revision:7,withdrawn:false,
    fields:{...emptySourceFields(kind,'Legacy'),sources:[{sourceId:source,subjectId:id}],...extra} as never,claimIds:[]} as Contribution);
};
describe('legacy access retirement guards (r2111b)',()=>{
  it('lets a record go only when nothing else holds it',()=>{
    const parking=legacy('PARKING',{sectorIds:[sector]}),approach=legacy('APPROACH',{sectorId:sector,parkingId:parking.record.id});
    const graph=new Map([[parking.record.id,parking],[approach.record.id,approach]]),keys=(s:RecordState)=>new Set(s.contributions.map(c=>c.key));
    // Retired together: the approach is not a dependent.
    expect(legacyAccessRefusal(parking,keys(parking),graph,new Set([parking.record.id,approach.record.id]))).toBeNull();
    // Alone: the live approach still uses the parking.
    expect(legacyAccessRefusal(parking,keys(parking),graph,new Set([parking.record.id]))).toEqual({reason:'live_dependent',detail:approach.record.id});
    // An archived approach does not hold it.
    const archived=new Map(graph);archived.set(approach.record.id,{...approach,record:{...approach.record,stage:'ARCHIVED'}});
    expect(legacyAccessRefusal(parking,keys(parking),archived,new Set([parking.record.id]))).toBeNull();
    expect(legacyAccessRefusal({...approach,createdByHuman:true},keys(approach),graph,new Set())).toEqual({reason:'person_created'});
    expect(legacyAccessRefusal({...approach,corrections:{description:'x'}},keys(approach),graph,new Set())).toEqual({reason:'person_correction',detail:'description'});
    // An owner-written field is not a person's correction.
    expect(legacyAccessRefusal({...approach,corrections:{visibility:'PUBLIC'}},keys(approach),graph,new Set())).toBeNull();
    const carried={...approach,contributions:[...approach.contributions,{...approach.contributions[0]!,key:'rocksuite:'+source+':'+approach.record.id}]};
    expect(legacyAccessRefusal(carried,keys(approach),graph,new Set())).toEqual({reason:'other_contribution',detail:'rocksuite:'+source+':'+approach.record.id});
  });
});
