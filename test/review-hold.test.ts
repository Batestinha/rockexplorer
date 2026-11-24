import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {RockSuiteClimbDeliverySchema} from '../src/climbing/climb-delivery.js';
import {areaLearningSupport,learningEligibility} from '../src/climbing/learning.js';
import {ClimbingRecordSchema,type ClimbingKind,type ClimbingRecord,type RecordFields} from '../src/climbing/model.js';
import {acceptReview,applyDeliveredClaim,contribute,editRecord,newHumanRecord,newSourceRecord,previewPendingUpdate,
  recordsAcceptedWith,reviewReceipt,stashPendingUpdate,withReviewHold,type Contribution,type RecordState} from '../src/climbing/record-state.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';

const mutationId='11111111-1111-4111-8111-111111111111';
function boulder(id='boulder'):ClimbingRecord{return ClimbingRecordSchema.parse({
  id,revision:1,kind:'BOULDER',name:'Example',description:'',parentId:'sector',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:{type:'Point',coordinates:[-8,40]},footprint:null,horizontalUncertaintyMetres:2,precision:'PRECISE',evidenceIds:['observation']},
  sources:[],characteristics:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
  establishment:[{id:'observation',origin:'SOURCE',independent:true,scannerDerived:false,uncertain:false,withdrawn:false,presence:'PRESENT',
    position:{type:'Point',coordinates:[-8,40]},horizontalUncertaintyMetres:2,citationId:'citation',revision:1}],
});}
function claim(revision=1,name='Book name'):Contribution{const {id:_id,revision:_revision,...fields}=boulder();
  return {key:'source:subject',revision,withdrawn:false,fields:{...fields,name,sources:[{sourceId:'source',subjectId:'subject'}]},claimIds:['claim-'+revision]};}
const edit=(expectedRevision:number,patch:Record<string,unknown>)=>({mutationId,expectedRevision,patch,reset:[]}) as Parameters<typeof editRecord>[1];
function place(id:string,kind:ClimbingKind,parentId:string|null,pending:boolean,extra:Partial<RecordFields>={}):RecordState{
  const fields={...emptySourceFields(kind,id),parentId,...extra};
  const state=newSourceRecord(id,{key:'source:'+id,revision:1,withdrawn:false,fields,claimIds:['claim-'+id]});
  return pending?withReviewHold(state,{requestId:randomUUID()}):state;
}

describe('human review in Rockdev (2026-11-24)',()=>{
  it('stores a delivery that still needs a person as pending, and an identical redelivery does not bump it',()=>{
    const requestId=randomUUID();
    const delivered=applyDeliveredClaim(undefined,'native-id',claim(),{requestId},undefined,false);
    expect(delivered.record.review).toBe('PENDING');
    expect(delivered.record.stage).not.toBe('ARCHIVED');
    expect(delivered.reviewHold).toEqual({requestId});
    expect(applyDeliveredClaim(delivered,'native-id',claim(),{requestId},undefined,false)).toBe(delivered);
  });
  it('keeps an edit pending until submit, then accepts it once',()=>{
    const requestId=randomUUID();
    const held=withReviewHold(newSourceRecord('native-id',claim()),{requestId});
    const edited=editRecord(held,edit(held.record.revision,{name:'Field name'}));
    expect(edited.record.review).toBe('PENDING');
    expect(edited.record.name).toBe('Field name');
    expect(edited.record.stage).not.toBe('ARCHIVED');
    expect(edited.record.revision).toBe(held.record.revision+1);
    const accepted=acceptReview(edited,edited.record.revision);
    expect(accepted.record.revision).toBe(edited.record.revision+1);
    expect(accepted.record.review).toBeUndefined();
    expect(accepted.reviewHold).toBeUndefined();
    expect(accepted.record.name).toBe('Field name');
    expect(reviewReceipt(edited,accepted)).toMatchObject({requestId,contributionKey:'source:subject',
      fields:expect.arrayContaining([{field:'name',delivered:'Book name',accepted:'Field name',changed:true}])});
  });
  it('treats a missing review flag as accepted, and a person cannot create a pending record',()=>{
    const settled=applyDeliveredClaim(undefined,'native-id',claim(),undefined,undefined,false);
    expect(settled.record.review).toBeUndefined();
    expect(settled.reviewHold).toBeUndefined();
    const human=newHumanRecord(ClimbingRecordSchema.parse({...boulder('human'),review:'PENDING'}));
    expect(human.record.review).toBeUndefined();
    expect(human.reviewHold).toBeUndefined();
    expect(()=>acceptReview(human,human.record.revision)).toThrow(/not pending review/u);
    expect(()=>acceptReview(settled,settled.record.revision)).toThrow(/not pending review/u);
  });
  it('keeps an already public record public and stashes the later delivery until submit',()=>{
    const requestId=randomUUID();
    const accepted=newSourceRecord('native-id',claim());
    const incoming=claim(2,'New book name');incoming.fields.description='Source notes';
    expect(stashPendingUpdate(accepted,claim(),requestId)).toBe(accepted);
    const stashed=stashPendingUpdate(accepted,incoming,requestId);
    expect(stashed.record.name).toBe('Book name');
    expect(stashed.record.review).toBeUndefined();
    expect(stashed.pendingUpdate?.requestId).toBe(requestId);
    expect(stashPendingUpdate(stashed,incoming,randomUUID())).toBe(stashed);
    const preview=previewPendingUpdate(stashed);
    expect(preview).toMatchObject({name:'New book name',description:'Source notes',review:'PENDING',revision:stashed.record.revision});
    expect(stashed.record.review).toBeUndefined();
    expect(stashed.record.name).toBe('Book name');
    const edited=editRecord(stashed,edit(stashed.record.revision,{name:'Corrected'}));
    expect(edited.record).toMatchObject({name:'Book name',description:'',revision:stashed.record.revision+1});
    expect(edited.pendingCorrections?.name).toBe('Corrected');
    expect(previewPendingUpdate(edited)).toMatchObject({name:'Corrected',description:'Source notes',review:'PENDING'});
    const submitted=acceptReview(edited,edited.record.revision);
    expect(submitted.record).toMatchObject({name:'Corrected',description:'Source notes',revision:edited.record.revision+1});
    expect(submitted.record.review).toBeUndefined();
    expect(submitted.pendingUpdate).toBeUndefined();
    expect(submitted.pendingCorrections).toBeUndefined();
    expect(reviewReceipt(edited,submitted)?.fields.filter(field=>field.field==='name'||field.field==='description')).toEqual([
      {field:'description',delivered:'Source notes',accepted:'Source notes',changed:false},
      {field:'name',delivered:'New book name',accepted:'Corrected',changed:true}]);
    const restated=stashPendingUpdate(edited,claim(),requestId);
    expect(restated.pendingUpdate).toBeUndefined();
    expect(restated.pendingCorrections).toBeUndefined();
    expect(restated.record.name).toBe('Book name');
  });
  it('keeps a correction on a pending record when a later delivery changes the other fields',()=>{
    const requestId=randomUUID();
    let pending=withReviewHold(newSourceRecord('native-id',claim()),{requestId});
    pending=editRecord(pending,edit(pending.record.revision,{name:'Corrected'}));
    const incoming=claim(2,'Source rename');incoming.fields.description='Source notes';
    const updated=contribute(pending,incoming);
    expect(updated.record.name).toBe('Corrected');
    expect(updated.record.description).toBe('Source notes');
    expect(updated.record.review).toBe('PENDING');
    expect(updated.reviewHold).toEqual({requestId});
  });
  it('archives an untouched pending record when its source withdraws it, and leaves the hold',()=>{
    const requestId=randomUUID();
    const pending=withReviewHold(newSourceRecord('native-id',claim()),{requestId});
    const withdrawn=contribute(pending,{...claim(2),withdrawn:true});
    expect(withdrawn.record.stage).toBe('ARCHIVED');
    expect(withdrawn.record.review).toBe('PENDING');
    expect(withdrawn.reviewHold).toEqual({requestId});
  });
  it('submits a climb with its pending ancestors, and a sector with its pending approach, never a sibling climb',()=>{
    const approach=(pending:boolean)=>place('approach','APPROACH','area',pending,{sectorId:'sector'});
    const tree=(areaPending:boolean)=>new Map<string,RecordState>([
      ['region',place('region','REGION',null,true)],
      ['area',place('area','AREA','region',areaPending)],
      ['sector',place('sector','SECTOR','area',true)],
      ['climb',place('climb','PROBLEM','sector',true)],
      ['sibling',place('sibling','PROBLEM','sector',true)],
      ['approach',approach(true)],
    ]);
    expect(recordsAcceptedWith('climb',tree(true))).toEqual(['climb','sector','area','region']);
    expect(recordsAcceptedWith('climb',tree(false))).toEqual(['climb','sector','region']);
    expect(recordsAcceptedWith('sector',tree(true))).toEqual(['sector','area','region','approach']);
    expect(()=>recordsAcceptedWith('approach',tree(true))).toThrow(/Submit the sector before its parking or approach/u);
    const sectorAccepted=new Map<string,RecordState>([
      ['area',place('area','AREA','region',true)],
      ['sector',place('sector','SECTOR','area',false)],
      ['approach',approach(true)],
    ]);
    expect(recordsAcceptedWith('approach',sectorAccepted)).toEqual(['approach','area']);
  });
  it('does not turn a pending record into a learning label',()=>{
    const region={kind:'REGION' as const,stage:'DEVELOPMENT_STARTED' as const,spatial:boulder().spatial,establishment:[]};
    expect(learningEligibility(region)).toEqual({eligible:false,reason:'NOT_PHYSICAL'});
    expect(learningEligibility({...region,review:'PENDING'})).toEqual({eligible:false,reason:'PENDING_REVIEW'});
    expect(areaLearningSupport({...region,review:'PENDING'})).toEqual({eligible:false,reason:'PENDING_REVIEW'});
    const physical=boulder();
    expect(learningEligibility(physical).eligible).toBe(true);
    expect(learningEligibility({...physical,review:'PENDING'})).toEqual({eligible:false,reason:'PENDING_REVIEW'});
    expect(areaLearningSupport({...physical,review:'PENDING'})).toEqual({eligible:false,reason:'PENDING_REVIEW'});
  });
  it('accepts the delivery flag and refuses a producer-supplied review field',()=>{
    const required=preparedDelivery();required.assembly.humanReview='REQUIRED';
    expect(RockSuiteClimbDeliverySchema.safeParse(required).success).toBe(true);
    const settled=preparedDelivery();settled.assembly.humanReview='SETTLED';
    expect(RockSuiteClimbDeliverySchema.safeParse(settled).success).toBe(true);
    expect(RockSuiteClimbDeliverySchema.safeParse(preparedDelivery()).success).toBe(true);
    const refused=preparedDelivery();
    refused.records[0]!.fields={...refused.records[0]!.fields,review:'PENDING'};
    expect(RockSuiteClimbDeliverySchema.safeParse(refused).success).toBe(false);
  });
});
