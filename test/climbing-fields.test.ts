import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema} from '../src/climbing/model.js';
import {FieldEditSchema,fieldPatch} from '../src/climbing/fields.js';

const basis=ClimbingRecordSchema.parse({id:'problem',revision:1,kind:'PROBLEM',parentId:null,name:'Problem',description:'',
  visibility:'MEMBERS',stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
describe('canonical field edits',()=>{
  it('preserves another characteristic while comparing the exact edited field',()=>{
    const current={...basis,revision:2,characteristics:[{key:'HIGHBALL' as const,valueSchemaVersion:1 as const,value:{heightMetres:7}}]};
    const edit=FieldEditSchema.parse({mutationId:randomUUID(),expectedRevision:1,field:'CHARACTERISTIC',key:'LANDING',
      value:{key:'LANDING',valueSchemaVersion:1,value:{stars:2}}});
    expect(fieldPatch(current,basis,edit).characteristics).toEqual([...current.characteristics,edit.value]);
    expect(()=>FieldEditSchema.parse({...edit,key:'HIGHBALL'})).toThrow();
  });
  it('rejects characteristics and grades on the wrong record kind',()=>{
    const region={...basis,kind:'REGION' as const};
    expect(()=>fieldPatch(region,region,{mutationId:randomUUID(),expectedRevision:1,field:'GRADE',value:{system:'FONT',value:'7A'}})).toThrow();
    expect(()=>fieldPatch(region,region,{mutationId:randomUUID(),expectedRevision:1,field:'CHARACTERISTIC',key:'LANDING',value:null})).toThrow();
  });
});
