import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {contribute,newSourceRecord,type Contribution} from '../src/climbing/record-state.js';
import {accessRecord} from '../src/climbing/access-projection.js';
import type {RecordFields} from '../src/climbing/model.js';

const line=[[-8,40],[-8.001,40],[-8.002,40.001]] as [number,number][];
function segment(fields:Partial<RecordFields>):RecordFields{
  const {id:_id,revision:_revision,...base}=accessRecord(randomUUID(),'PATH_SEGMENT','Imported segment','MEMBERS');
  return {...base,line:{type:'LineString',coordinates:line},...fields};
}
describe('retained path sections follow the stated line',()=>{
  it('keeps sections a contribution states and drops them when a later revision states only the line',()=>{
    const key='source_access:segment',routed:Contribution={key,revision:1,withdrawn:false,claimIds:[],
      fields:segment({pathSections:[{mode:'FREE',coordinates:line.slice(0,2)},{mode:'FREE',coordinates:line.slice(1)}]})};
    const state=newSourceRecord(randomUUID(),routed);
    expect(state.record.pathSections).toHaveLength(2);
    const plain=contribute(state,{...routed,revision:2,fields:segment({})});
    expect(plain.record.pathSections).toBeUndefined();expect(plain.record.line?.coordinates).toEqual(line);
    const again=contribute(plain,{...routed,revision:3});
    expect(again.record.pathSections).toHaveLength(2);
  });
  it('leaves sections an editor corrected in place',()=>{
    const key='source_access:segment',base:Contribution={key,revision:1,withdrawn:false,claimIds:[],fields:segment({})};
    const state={...newSourceRecord(randomUUID(),base),corrections:{pathSections:[{mode:'FREE' as const,coordinates:line}]}};
    expect(contribute(state,{...base,revision:2}).record.pathSections).toHaveLength(1);
  });
});
