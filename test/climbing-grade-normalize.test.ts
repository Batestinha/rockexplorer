import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {normalizeGrade} from '../src/climbing/grade-normalize.js';
import {contribute,editRecord,newHumanRecord,newSourceRecord,resolveRecordState} from '../src/climbing/record-state.js';
import {problemCreationRecord} from '../src/climbing/problem-command.js';
import {shownGrade} from '../src/climbing/explorer.js';

const read=(value:string,system='UNSPECIFIED')=>normalizeGrade({system,value});
const font=(value:string)=>({system:'Font',value});

describe('every boulder grade reads as Font with capital letters',()=>{
  it('capitalises Font, including split and slash grades, trailing dots and degree signs',()=>{
    for(const [given,want] of [['6a','6A'],['7b+','7B+'],['6b/c','6B/C'],['7c/8a','7C/8A'],['6c/+','6C/+'],['8b+','8B+'],
      ['6b.','6B'],['4','4'],['5+','5+'],['7A','7A'],['7A+/7A(drop-off)','7A+/7A(drop-off)'],['7a+/7a(drop-off)','7A+/7A(drop-off)']] as const)
      expect(read(given)).toEqual(font(want));
  });
  it('converts the V-scale, keeping annotations such as a sit start',()=>{
    for(const [given,want] of [['VB','3'],['V0','4'],['V0+','4+'],['V1','5'],['V2','5+'],['V3','6A'],['V4','6B'],['V5','6C'],
      ['V6','7A'],['V7','7A+'],['V8','7B'],['V9','7C'],['V10','7C+'],['V11','8A'],['V12','8A+'],['V13','8B'],['V14','8B+'],
      ['V15','8C'],['V16','8C+'],['V17','9A'],['V0-','4-'],['V3/4','6A+'],['V4/5','6B+'],['V5/6','6C+'],['V8/9','7B+'],['V1 CS','5 CS'],['CS V6','CS 7A'],['V3 CS','6A CS']] as const)
      expect(read(given)).toEqual(font(want));
  });
  it('reads Roman numerals as Font, with or without a degree sign; bare V is five, not the V-scale',()=>{
    for(const [given,want] of [['III','3'],['III+','3+'],['IV','4'],['IV+','4+'],['V','5'],['V+','5+'],['IVº','4'],['IIIº','3'],
      ['Vº','5'],['III°','3']] as const)expect(read(given)).toEqual(font(want));
    expect(read('V','Font')).toEqual(font('5'));expect(read('IV+','Font')).toEqual(font('4+'));
  });
  it('leaves what is not a boulder grade exactly as printed, system included',()=>{
    for(const value of ['A1','A0/7a+','6c/A1 (7a+/b)','6b/A1 (1 passo)','VI','6a 6b','?','10a'])
      expect(read(value)).toEqual({system:'UNSPECIFIED',value});
    expect(normalizeGrade({system:'UIAA',value:'V+'})).toEqual({system:'UIAA',value:'V+'});
    expect(normalizeGrade(null)).toBeNull();
  });
  it('is idempotent',()=>{
    for(const value of ['6a','6b/c','6c/+','V1 CS','CS V6','IVº','V','V0-','7a+/7a(drop-off)','A0/7a+','6b.'])
      {const once=read(value);expect(normalizeGrade(once)).toEqual(once);}
  });
  it('shows Font bare, as unspecified grades were',()=>{
    expect(shownGrade(font('6A'))).toBe('6A');expect(shownGrade({system:'UNSPECIFIED',value:'A1'})).toBe('A1');
    expect(shownGrade({system:'UIAA',value:'V+'})).toBe('UIAA V+');
  });
});

describe('records resolve to Font while the evidence keeps what was printed',()=>{
  const problem=(grade:{system:string;value:string})=>{const {id:_i,revision:_r,...fields}=problemCreationRecord(randomUUID(),randomUUID(),{
    mutationId:randomUUID(),problemName:'Pedra',gradeSystem:grade.system,gradeValue:grade.value,characteristics:[],observedAt:'2026-11-09T00:00:00Z'} as never);return fields;};
  it('resolves a source grade and keeps the contribution as stated',()=>{
    const state=newSourceRecord(randomUUID(),{key:'climbing_ingest:x:y',revision:1,withdrawn:false,claimIds:[],fields:problem({system:'UNSPECIFIED',value:'6b/c'})});
    expect(state.record.grade).toEqual(font('6B/C'));
    expect(state.contributions[0]!.fields.grade).toEqual({system:'UNSPECIFIED',value:'6b/c'});
    const next=contribute(state,{key:'climbing_ingest:x:y',revision:2,withdrawn:false,claimIds:[],fields:problem({system:'UNSPECIFIED',value:'V4'})});
    expect(next.record.grade).toEqual(font('6B'));expect(resolveRecordState(next)).toMatchObject({grade:font('6B')});
  });
  it('resolves an editor correction and a new human record',()=>{
    const state=newHumanRecord({...problem({system:'UNSPECIFIED',value:'6a'}),id:randomUUID(),revision:1});
    const edited=editRecord(state,{mutationId:randomUUID(),expectedRevision:state.record.revision,patch:{grade:{system:'Font',value:'7c/8a'}},reset:[]});
    expect(edited.record.grade).toEqual(font('7C/8A'));expect(edited.corrections.grade).toEqual({system:'Font',value:'7c/8a'});
    const human=newHumanRecord(problemCreationRecord(randomUUID(),randomUUID(),{mutationId:randomUUID(),problemName:'Nova',gradeSystem:'Font',gradeValue:'iv'.toUpperCase()+'+',
      characteristics:[],observedAt:'2026-11-09T00:00:00Z'} as never));
    expect(human.record.grade).toEqual(font('4+'));expect(human.corrections.grade).toEqual({system:'Font',value:'IV+'});
  });
});

describe('a project route or pitch reads "Proj", and the conversion keeps what the guide printed (2026-11-20)',()=>{
  const problemFields=(()=>{const {id:_i,revision:_r,...fields}=problemCreationRecord(randomUUID(),randomUUID(),{
    mutationId:randomUUID(),problemName:'Via',gradeSystem:'French',gradeValue:'6a',characteristics:[],observedAt:'2026-11-20T00:00:00Z'} as never);return fields;})();
  const route=(value:string,system='French')=>({...problemFields,kind:'ROUTE' as const,grade:{system,value}});
  const source=(fields:ReturnType<typeof route>)=>newSourceRecord(randomUUID(),{key:'rocksuite:4f643465-c4a3-40e7-9366-c5afbcea65b8:r',revision:1,withdrawn:false,claimIds:[],fields});
  it('resolves every printed project marker to Proj',()=>{
    for(const printed of ['Proj. (8?)','Proj','Proj.','Projecto 7b?','project','PROJETO']){
      const state=source(route(printed));
      expect(state.record.grade).toEqual({system:'UNSPECIFIED',value:'Proj'});
      expect(state.record.gradeConversion).toEqual({source:{system:'French',value:printed},status:'UNRESOLVED',french:null,tableVersion:null,qualifiers:[]});
      expect(state.contributions[0]!.fields.grade).toEqual({system:'French',value:printed});
      expect(resolveRecordState(state)).toMatchObject({grade:{system:'UNSPECIFIED',value:'Proj'},gradeConversion:{source:{value:printed}}});
    }
  });
  it('leaves ordinary route grades and words that only start like a marker alone',()=>{
    expect(source(route('6a+')).record.grade).toEqual({system:'French',value:'6a+'});
    for(const printed of ['Projeção','Projectile 6a','? Proj'])expect(source(route(printed)).record.grade?.value).not.toBe('Proj');
  });
});
