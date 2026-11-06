import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {newSourceRecord,contribute,editRecord,type Contribution} from '../src/climbing/record-state.js';
import {sourceReview} from '../src/climbing/source-review.js';
const record=ClimbingRecordSchema.parse({id:'opaque:place',revision:1,kind:'PLACE',name:'Guide name',description:'Guide description',
  parentId:null,visibility:'MEMBERS',stage:'SCOUTED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const contribution=(revision:number,name:string):Contribution=>{const {id,revision:_,...fields}=record;return {key:'guide',revision,withdrawn:false,fields:{...fields,name},claimIds:[]};};
const mutationId='11111111-1111-4111-8111-111111111111';
describe('source comparison at the owner',()=>{
  it('shows a retained correction against the latest guide claim and previews its exact reset',()=>{
    const initial=newSourceRecord(record.id,contribution(1,'Guide name')),
      corrected=editRecord(initial,{mutationId,expectedRevision:1,patch:{name:'Field name'},reset:[]}),
      refreshed=contribute(corrected,contribution(2,'Revised guide name')),
      evidence={id:record.id,revision:refreshed.record.revision,facts:[]};
    const view=sourceReview(refreshed,evidence,['MEMBERS']);
    expect(view.fields.find(f=>f.field==='name')).toEqual({field:'name',currentValue:'Field name',sourceValue:'Revised guide name',corrected:true,conflictingSources:false});
    const reset=editRecord(refreshed,{mutationId,expectedRevision:view.revision,patch:{},reset:['name']});
    expect(reset.record.name).toBe(view.fields.find(f=>f.field==='name')!.sourceValue);
    expect(()=>editRecord(reset,{mutationId,expectedRevision:view.revision,patch:{},reset:['name']})).toThrow(/changed/);
    expect(refreshed.corrections.name).toBe('Field name');
  });
  it('retains withdrawal and differing sources without exposing a protected withdrawn contribution',()=>{
    let state=newSourceRecord(record.id,contribution(1,'First'));
    state=contribute(state,{...contribution(1,'Second'),key:'other'});
    state=contribute(state,{...contribution(1,'Secret'),key:'protected',withdrawn:true,fields:{...contribution(1,'Secret').fields,visibility:'PRIVATE'}});
    const view=sourceReview(state,{id:state.record.id,revision:state.record.revision,facts:[]},['MEMBERS']);
    expect(view.sources.map(s=>s.key)).toEqual(['guide','other']);
    expect(view.fields.find(f=>f.field==='name')!.conflictingSources).toBe(true);
    state=contribute(state,{...contribution(2,'First'),withdrawn:true});
    expect(sourceReview(state,{id:state.record.id,revision:state.record.revision,facts:[]},['MEMBERS']).sources)
      .toContainEqual({key:'guide',withdrawn:true,scannerDerived:false});
  });
});
