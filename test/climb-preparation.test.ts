import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {RockSuiteClimbDeliverySchema,validateCurrentClimbDelivery,missingClimbElements} from '../src/climbing/climb-delivery.js';
import {assertClimbingGraph} from '../src/climbing/model.js';
import {newSourceRecord,newHumanRecord} from '../src/climbing/record-state.js';
import {planSourceWithdrawal} from '../src/climbing/source-withdrawal.js';
import {completeDelivery,preparedDelivery} from './fixtures/climb-delivery.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
describe('current climb preparation gate',()=>{
 it('retains a source absence on its own sector without asserting a usable access graph',()=>{
  const p=preparedDelivery(),sector=p.records.find(r=>r.id==='sector')!;
  const access=sector.fields.container!.access!;
  const assessment={reason:'The inspected guide gives no parking or approach.',sourceDocumentId:p.sourceDocumentId,
    sourceSha256:p.sourceSha256,assessmentId:randomUUID(),evidenceSha256:'c'.repeat(64)};
  const sourceOmission={kind:'PARKING_AND_APPROACH_NOT_STATED' as const,sourceSubjectId:sector.fields.sources[0]!.subjectId,
    wholeSourceEvidenceSha256:'d'.repeat(64),assessment};
  p.assembly.assessmentIds.push(assessment.assessmentId);
  sector.fields.container!.access={...access,sourceOmission};
  expect(validateCurrentClimbDelivery(p)).toEqual(p);
  const state=newSourceRecord(sector.id,{key:'rocksuite:'+p.sourceId+':'+sector.id,revision:1,withdrawn:false,
    fields:sector.fields,claimIds:sector.evidenceIds});
  expect(state.record.container?.access).toEqual({...access,sourceOmission});
  for(const incompatible of [
    {complete:true,missing:[]},
    {parkingIds:['a-parking']},
    {approachIds:['a-walk']},
    {missing:['approach','parking_connection'] as typeof access.missing},
    {sourceOmission:{...sourceOmission,sourceSubjectId:p.records[1]!.fields.sources[0]!.subjectId}},
    {sourceOmission:{...sourceOmission,assessment:{...assessment,sourceSha256:'b'.repeat(64)}}},
    {sourceOmission:{...sourceOmission,assessment:{...assessment,sourceDocumentId:randomUUID()}}},
    {sourceOmission:{...sourceOmission,assessment:{...assessment,assessmentId:randomUUID()}}},
  ]){
    sector.fields.container!.access={...access,sourceOmission,...incompatible};
    expect(()=>validateCurrentClimbDelivery(p)).toThrow();
  }
  sector.fields.container!.access={...access,sourceOmission};
  sector.fields.approachNotStated={evidenceIds:sector.evidenceIds};
  expect(()=>validateCurrentClimbDelivery(p)).toThrow('sector_source_access_absence_conflict');
  delete sector.fields.approachNotStated;
  sector.fields.container!.access=access;
  expect(validateCurrentClimbDelivery(p)).toEqual(p);
 });
 it('decodes history but refuses a new upsert under historical preparation rules',()=>{expect(RockSuiteClimbDeliverySchema.safeParse(completeDelivery()).success).toBe(true);expect(()=>validateCurrentClimbDelivery(completeDelivery())).toThrow('source_contribution_v2_required');});
 it('accepts one climb on its physical rock with verified preparation',()=>{const p=preparedDelivery();expect(validateCurrentClimbDelivery(p)).toEqual(p);assertClimbingGraph(p.records.map(r=>({...r.fields,id:r.id,revision:r.revision})));});
 it('retains original-photo history but never admits it as cleaned display preparation',()=>{
  const p=preparedDelivery();p.records.at(-1)!.fields.media[0]!.preparation!.outcome='ORIGINAL_PRESERVED';
  expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
  expect(()=>validateCurrentClimbDelivery(p)).toThrow('topo_clean_display_required');
 });
 it('rejects unfinished cleanup and unsupported map absence, while allowing either physical rock form',()=>{let p=preparedDelivery();delete p.records.at(-1)!.fields.media[0]!.preparation;expect(()=>validateCurrentClimbDelivery(p)).toThrow('topo_preparation');
  p=preparedDelivery();p.assembly.assessmentIds=[];expect(()=>validateCurrentClimbDelivery(p)).toThrow('absence_unverified');
  p=preparedDelivery();p.records[3]!.fields.rock=undefined;p.records[3]!.fields.spatial.point=null;expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();
  p=preparedDelivery();p.records[3]!.fields.kind='CLIFF';expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();});
 it('allows explicit unknown rock positions without inventing container coordinates',()=>{
  const p=preparedDelivery();expect(p.records.filter(r=>r.fields.container).every(r=>!r.fields.spatial.point&&!r.fields.spatial.footprint)).toBe(true);
  expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();
  p.records[3]!.fields.spatial.point=null;expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
  expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();
  const unsupported=preparedDelivery();unsupported.records[3]!.fields.spatial.evidenceIds=['absent-evidence'];
  expect(()=>validateCurrentClimbDelivery(unsupported)).toThrow('rock_position_evidence_required');
 });
 it('keeps historical rules readable without admitting a new import under them',()=>{
  const p=preparedDelivery();p.assembly.rulesVersion=2;expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
  expect(()=>validateCurrentClimbDelivery(p)).toThrow('climb_preparation_rules_required');
 });
 it('rejects orphan sectors even when historical omission metadata would allow them',()=>{
  const p=preparedDelivery(),c=p.records.find(r=>r.id==='climb')!,s=p.records.find(r=>r.id==='sector')!;
  p.records=p.records.filter(r=>!['area','region'].includes(r.id));s.fields.parentId=null;
  c.fields.climb!.areaId=null;c.fields.climb!.regionId=null;
  const assessmentId=randomUUID();p.assembly.assessmentIds.push(assessmentId);
  c.fields.climb!.omissions=missingClimbElements({...c.fields,id:c.id,revision:1}).map(element=>({element,
    reason:'Historical missing ancestry',assessmentId,sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,evidenceSha256:'e'.repeat(64)}));
  s.fields.parentOmission=c.fields.climb!.omissions.find(o=>o.element==='area')!;
  expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
  expect(()=>validateCurrentClimbDelivery(p)).toThrow('climb_container_ancestry_required');
 });
 it('accepts unnamed, genuinely incomplete climbs only with located physical ownership and assessed omissions',()=>{const p=preparedDelivery(),c=p.records.at(-1)!;c.fields.name='';c.fields.media=[];c.fields.climb!.drawings=[];
  const assessmentId=randomUUID();p.assembly.assessmentIds.push(assessmentId);
  c.fields.climb!.omissions=missingClimbElements({...c.fields,id:c.id,revision:1}).map(element=>({element,reason:'Missing in the inspected source',assessmentId,
   sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,evidenceSha256:'e'.repeat(64)}));expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();
  c.fields.climb!.omissions.pop();expect(()=>validateCurrentClimbDelivery(p)).toThrow();});
 it('withdraws source-only branches without losing identities and protects independent children',()=>{
  const p=preparedDelivery(),states=new Map(p.records.map(r=>[r.id,newSourceRecord(r.id,{key:'rocksuite:'+p.sourceId+':'+r.id,revision:1,withdrawn:false,fields:r.fields,claimIds:r.evidenceIds})]));
  const gone=planSourceWithdrawal(states,p.sourceId);expect(gone.changed.size).toBe(5);expect([...gone.changed.values()].every(s=>s.record.stage==='ARCHIVED')).toBe(true);
  for(const [id,s] of gone.changed)expect(s.record.revision).toBe(states.get(id)!.record.revision+1);
  const human=newHumanRecord({...p.records.at(-1)!.fields,id:'human-climb',revision:1});states.set(human.record.id,human);
  const kept=planSourceWithdrawal(states,p.sourceId);expect([...kept.changed.keys()]).toEqual(['climb']);expect(kept.protectedIds).toEqual(['area','region','rock','sector']);
 });
 it('validates delivered metres; a producer ranking is no longer checked (rules 6: the owner decides the preferred approach)',()=>{
  const p=preparedDelivery(),sector=p.records.find(r=>r.id==='sector')!,ids=['long-low','short-high'];
  for(const [i,id] of ids.entries()){
   const assessmentId=randomUUID();p.assembly.assessmentIds.push(assessmentId);
   const evidenceIds=[randomUUID()],fields=emptySourceFields('APPROACH',id);fields.parentId='area';fields.sectorId='sector';fields.sources=sector.fields.sources;
   fields.sourceAccess={minutes:null,metres:i?100:1000,lineOrigin:null,guideEvidence:{sourceId:p.sourceId,edition:p.sourceDocumentId,recordedAt:p.assembly.completedAt,evidenceId:evidenceIds[0]!}};
   fields.approachClassification={schemaVersion:1,owner:'ROCKINGEST',recipe:'approach-classification-v1',assessmentId,
    distance:{metres:i?100:1000,basis:'SOURCE_STATED',stars:i?3:2,evidenceIds},
    exposure:{rating:i?'HIGH':'LOW',reason:'Source describes exposed scrambling on one path',evidenceIds},
    steepness:{rating:'MODERATE',reason:'Source describes the slope',evidenceIds},
    preference:{policy:'exposure-steepness-distance-v1',candidateIds:ids,rank:i+1,preferred:!i,uncertain:false}};
   fields.approachPreference={preferred:!i,tier:i+1,revision:1};
   p.records.push({id,revision:1,aliases:[],replaces:[],fields,evidenceIds});
  }
  sector.fields.container!.access!.approachIds=ids;
  sector.fields.container!.access!.missing=['parking','parking_connection','sector_border'];
  expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();
  const missingGuide=structuredClone(p);delete missingGuide.records.at(-1)!.fields.sourceAccess!.guideEvidence;
  expect(()=>validateCurrentClimbDelivery(missingGuide)).toThrow('guide_approach_evidence_required');
  p.records.at(-1)!.fields.approachClassification!.distance.metres=20;expect(()=>validateCurrentClimbDelivery(p)).toThrow('distance_mismatch');
  p.records.at(-1)!.fields.approachClassification!.distance.metres=100;
  p.records.at(-1)!.fields.approachClassification!.preference.rank=1;
  p.records.at(-1)!.fields.approachPreference!.tier=1;expect(()=>validateCurrentClimbDelivery(p)).not.toThrow();
 });
});
