import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {newHumanRecord,newSourceRecord,contribute,editRecord,assertNoPendingSourceAssessment} from '../src/climbing/record-state.js';
import {validateFacilityContribution} from '../src/climbing/facility-contribution.js';
import {facilityContribution} from './fixtures/facility-contribution.js';
import {validateCurrentClimbDelivery,isClimbComplete,ClimbRulesRefusal,ClimbDeliveryCapabilitiesSchema} from '../src/climbing/climb-delivery.js';
import {emptyRopedClimb,emptyRouteStructure} from '../src/climbing/roped-model.js';
import type {ClimbingRecord} from '../src/climbing/model.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';
const digest=(c:string)=>c.repeat(64);
function candidate(){
  const p=preparedDelivery(),root=p.records.at(-1)!,rock=p.records.find(r=>r.id==='rock')!,sector=p.records.find(r=>r.id==='sector')!;
  p.assembly.rulesVersion=9;
  root.fields.kind='ROUTE';root.fields.roped=emptyRopedClimb();root.fields.route=emptyRouteStructure();
  root.fields.spatial=emptySourceFields('ROUTE','').spatial;
  rock.fields.kind='CLIFF';rock.fields.spatial=emptySourceFields('CLIFF','').spatial;
  const loc={sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,scopeSha256:digest('b'),questionKey:digest('c'),originalsSha256:digest('d'),
    evidenceIds:[root.evidenceIds[0]!],sectorId:sector.id};
  const map={...loc,questionKey:digest('e'),evidenceIds:[sector.evidenceIds[0]!]};root.evidenceIds.push(...map.evidenceIds);
  root.fields.climb!.processing=[{key:'location',element:'location',status:'PENDING',reason:'Individual location reading unfinished',sourceAssessment:loc},
    {key:'map',element:'container_maps',status:'PENDING',reason:'Original images await map assessment',sourceAssessment:map}];
  sector.fields.container!.guideMaps={status:'PENDING',reason:'Original images await map assessment',source:{...map}};
  return {p,root,rock,sector};
}
describe('Rules 9 scoped pending source assessments',()=>{
  it('accepts an independently associated but unplaced cliff beside its confirmed source drawing and pending map, without omissions or complete',()=>{
    const {p,root,sector}=candidate(),checked=validateCurrentClimbDelivery(p);
    const climb=checked.records.at(-1)!.fields;
    expect(climb.climb!.drawings).toEqual(root.fields.climb!.drawings);
    expect(climb.climb!.omissions).toEqual([]);
    expect(climb.spatial.point).toBeNull();
    expect(isClimbComplete({...climb,id:root.id,revision:root.revision} as ClimbingRecord)).toBe(false);
    expect(sector.fields.container!.guideMaps.status).toBe('PENDING');
  });
  it('rejects foreign scope, missing evidence and false coordinates, and no old rules silently admit these shapes',()=>{
    const changes=[
      ({p}:ReturnType<typeof candidate>)=>{p.assembly.rulesVersion=8;},
      ({root}:ReturnType<typeof candidate>)=>{root.fields.climb!.processing![0]!.sourceAssessment!.sectorId='elsewhere';},
      ({root}:ReturnType<typeof candidate>)=>{root.fields.climb!.processing![0]!.sourceAssessment!.sourceSha256=digest('9');},
      ({root}:ReturnType<typeof candidate>)=>{root.fields.climb!.processing![0]!.sourceAssessment!.evidenceIds=['different']},
      ({root}:ReturnType<typeof candidate>)=>{root.fields.spatial={...preparedDelivery().records.at(-1)!.fields.spatial,evidenceIds:root.evidenceIds};},
      ({rock}:ReturnType<typeof candidate>)=>{rock.fields.spatial={...preparedDelivery().records.at(-1)!.fields.spatial,evidenceIds:rock.evidenceIds};},
      ({root}:ReturnType<typeof candidate>)=>{root.fields.climb!.processing!.pop();},
      ({sector}:ReturnType<typeof candidate>)=>{const map=sector.fields.container!.guideMaps;if(map.status==='PENDING')map.source.questionKey=digest('7');},
    ];
    for(const mutation of changes){const fixture=candidate();mutation(fixture);expect(()=>validateCurrentClimbDelivery(fixture.p)).toThrow(ClimbRulesRefusal);}
  });
  it('parses old capability reply and holds the pending shape behind explicit new capability',()=>{
    const old={contract:'rocksuite.climb-delivery-capabilities.v1',rulesVersion:8,pendingSourceLines:true,markedCliffPlacement:true,markedPublicReview:true};
    expect(ClimbDeliveryCapabilitiesSchema.parse(old)).toEqual(old);
    expect(ClimbDeliveryCapabilitiesSchema.parse({...old,rulesVersion:9,pendingSourceAssessments:true}).pendingSourceAssessments).toBe(true);
  });
});


describe('receipt-only source assessment authority across read and editor contracts',()=>{
  const claim=(p:ReturnType<typeof candidate>['p'],r:ReturnType<typeof candidate>['root'])=>({
    key:'rocksuite:'+p.sourceId+':'+r.id,revision:1,withdrawn:false,fields:r.fields,claimIds:r.evidenceIds,
  });
  const edit=(state:ReturnType<typeof newSourceRecord>,patch:Parameters<typeof editRecord>[1]['patch'])=>
    editRecord(state,{mutationId:randomUUID(),expectedRevision:state.record.revision,patch,reset:[]});
  it('rejects new human-created route or sector and generic raw contributions; facility validation rejects both fields',()=>{
    const {p,root,sector}=candidate();
    expect(()=>newHumanRecord({...root.fields,id:root.id,revision:1})).toThrow(/Only a source contribution/);
    expect(()=>newHumanRecord({...sector.fields,id:sector.id,revision:1})).toThrow(/Only a source contribution/);
    expect(()=>assertNoPendingSourceAssessment(root.fields)).toThrow(/signed climb delivery/);
    expect(()=>assertNoPendingSourceAssessment(sector.fields)).toThrow(/signed climb delivery/);
    const facility=facilityContribution();
    expect(()=>validateFacilityContribution(facility)).not.toThrow();
    for(const injected of [{climb:root.fields.climb},{container:sector.fields.container}]){
      expect(()=>validateFacilityContribution({...facility,record:{...facility.record,fields:{...facility.record.fields,...injected}}})).toThrow();
    }
  });
  it('keeps an exact received source assessment through normal correction and does not freeze it when the source resolves',()=>{
    const {p,root,sector}=candidate(),original=claim(p,root);
    let state=newSourceRecord(root.id,original);
    const before=state.record.climb!.processing;
    state=edit(state,{description:'Person checked the description',climb:state.record.climb});
    expect(state.record.climb!.processing).toEqual(before);
    expect(state.corrections.climb).toBeUndefined();
    // Explicitly editing a different permitted climb field keeps the pending
    // source question, not a copied receipt in the local correction.
    state=edit(state,{climb:{...state.record.climb!,locationHint:{description:'A separately edited whereabouts description',evidenceIds:['person']}}});
    expect(state.record.climb!.processing).toEqual(before);
    expect(state.corrections.climb!.processing?.some(work=>work.sourceAssessment)).toBe(false);
    expect(()=>edit(state,{climb:{...state.record.climb!,processing:[]}})).toThrow(/Pending work stays/);
    expect(()=>edit(state,{climb:{...state.record.climb!,sectorId:'foreign'}})).toThrow(/reassessed/);
    expect(()=>edit(state,{parentId:'different-cliff',climb:{...state.record.climb!,rockId:'different-cliff'}})).toThrow(/physical cliff/);
    state=contribute(state,{...original,revision:2,fields:{...original.fields,climb:{...original.fields.climb!,processing:[]}}});
    expect(state.record.climb!.processing).toEqual([]);
    expect(state.record.description).toBe('Person checked the description');
    expect(state.record.climb!.locationHint?.description).toBe('A separately edited whereabouts description');
    let mapState=newSourceRecord(sector.id,claim(p,sector));
    const guideMaps=mapState.record.container!.guideMaps;
    mapState=edit(mapState,{description:'Checked sector text',container:mapState.record.container});
    expect(mapState.record.container!.guideMaps).toEqual(guideMaps);
    expect(mapState.corrections.container).toBeUndefined();
    expect(()=>edit(mapState,{container:{...mapState.record.container!,neighbourEvidenceIds:['unrelated']}})).toThrow(/read-only/);
  });
  it('cannot add a pending assessment through an ordinary edit of an unmarked source record',()=>{
    const {p,root,sector}=candidate();
    const plain=claim(p,root);plain.fields={...plain.fields,climb:{...plain.fields.climb!,processing:[]}};
    expect(()=>edit(newSourceRecord(root.id,plain),{climb:root.fields.climb})).toThrow(/Pending work stays/);
    const unprepared=claim(p,sector);unprepared.fields={...unprepared.fields};delete unprepared.fields.container;
    expect(()=>edit(newSourceRecord(sector.id,unprepared),{container:sector.fields.container})).toThrow(/Pending map assessment/);
  });
});
