import {describe,it,expect} from 'vitest';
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
