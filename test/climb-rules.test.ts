import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {RockSuiteClimbDeliverySchema,validateCurrentClimbDelivery,ClimbRulesRefusal,traceComparisonIssue,CLIMB_RULES_VERSION,
  type RockSuiteClimbDelivery} from '../src/climbing/climb-delivery.js';
import {approachLength,type ApproachCoordinate} from '../src/climbing/approach-network.js';
import {contribute,newSourceRecord,withCompletionHold,editRecord} from '../src/climbing/record-state.js';
import type {TraceComparison} from '../src/climbing/model.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';

const refusal=(p:unknown)=>{try{validateCurrentClimbDelivery(p);}catch(error){
  expect(error).toBeInstanceOf(ClimbRulesRefusal);return (error as ClimbRulesRefusal).reason;}return undefined;};
const sha=(c:string)=>c.repeat(64);
const point=(x:number,y=0):ApproachCoordinate=>[-9.4+x/85_000,38.7+y/111_000];
/** A delivery whose sector has one approach over one segment with the given geometry and comparisons. */
function withApproach(coordinates:ApproachCoordinate[],classification:'UNVERIFIED'|'ESTIMATED_CONNECTOR',comparisons:TraceComparison[]|undefined,
  sourceKind:'GUIDEBOOK'|'OSM'='GUIDEBOOK'):RockSuiteClimbDelivery{
  const p=preparedDelivery(),sector=p.records.find(r=>r.id==='sector')!,segmentId=randomUUID(),approachId=randomUUID(),evidenceIds=[randomUUID()];
  const segment=emptySourceFields('PATH_SEGMENT','Walk in');segment.parentId='area';segment.sources=sector.fields.sources;
  segment.line={type:'LineString',coordinates};
  segment.pathSections=[{mode:'FREE',coordinates,path:{schemaVersion:1,segmentId,revision:1,classification,
    sources:[{sourceId:p.sourceId,edition:p.sourceDocumentId,kind:sourceKind,permission:'UNKNOWN',recordedAt:p.assembly.completedAt}],
    evidence:{method:'UNKNOWN',notes:'',photoIds:[]},attributes:{},derivedFrom:[]}}];
  if(comparisons)segment.traceComparisons=comparisons;
  const approach=emptySourceFields('APPROACH','Walk in');approach.parentId='area';approach.sectorId='sector';approach.sources=sector.fields.sources;
  approach.segmentIds=[segmentId];
  approach.sourceAccess={minutes:null,metres:null,lineOrigin:null,guideEvidence:{sourceId:p.sourceId,edition:p.sourceDocumentId,recordedAt:p.assembly.completedAt,evidenceId:evidenceIds[0]!}};
  const assessmentId=randomUUID(),metres=approachLength(coordinates);p.assembly.assessmentIds.push(assessmentId);
  approach.approachClassification={schemaVersion:1,owner:'ROCKINGEST',recipe:'approach-classification-v1',assessmentId,
    distance:{metres,basis:classification==='ESTIMATED_CONNECTOR'?'ESTIMATED_GEOMETRY':'GEOMETRY',stars:metres<=500?3:metres<=2000?2:1,evidenceIds},
    exposure:{rating:'LOW',reason:'The guide describes an easy path',evidenceIds},steepness:{rating:'GENTLE',reason:'The guide describes a gentle path',evidenceIds},
    preference:{policy:'exposure-steepness-distance-v1',candidateIds:[approachId],rank:1,preferred:true,uncertain:false}};
  approach.approachPreference={preferred:true,tier:1,revision:1};
  p.records.push({id:segmentId,revision:1,aliases:[],replaces:[],fields:segment,evidenceIds},{id:approachId,revision:1,aliases:[],replaces:[],fields:approach,evidenceIds});
  sector.fields.container!.access!.approachIds=[approachId];sector.fields.container!.access!.missing=['parking','parking_connection','sector_border'];
  return p;
}
const trace=(first:number,last:number,outcome:'GUIDEBOOK'|'ALIGNED'='GUIDEBOOK',graph:string|null=sha('9')):TraceComparison=>
  ({mode:'TRACE',proofSha256:sha('1'),graphSha256:graph,chunkId:randomUUID(),first,last,traceSha256:sha('2'),outcome});
const route=(outcome:'ROUTED'|'NO_ROUTE'):TraceComparison=>
  ({mode:'ROUTE',proofSha256:sha('3'),graphSha256:sha('9'),chunkId:randomUUID(),first:0,last:1,traceSha256:sha('4'),outcome});

describe('delivery rules 6: the owner derives approach ratings and the preferred approach (2026-11-19)',()=>{
  const line=[point(0),point(40,10),point(90,30)];
  it('no longer requires or checks a producer ranking of the approaches',()=>{
    // Praia da Aroeira: rules 5's mandated ranking chose the wrong walk on UNKNOWN ratings. Any ranking is now accepted and ignored.
    const p=withApproach(line,'UNVERIFIED',[trace(0,2)]),c=p.records.at(-1)!.fields.approachClassification!;
    c.preference={...c.preference,rank:3,preferred:false,uncertain:true};p.records.at(-1)!.fields.approachPreference={preferred:false,tier:3,revision:1};
    expect(refusal(p)).toBeUndefined();
  });
  it('binds a source-stated preference to the guide\'s evidence, one per sector',()=>{
    const p=withApproach(line,'UNVERIFIED',[trace(0,2)]),approach=p.records.at(-1)!,c=approach.fields.approachClassification!;
    c.preference={policy:'SOURCE_STATED',candidateIds:approach.evidenceIds,rank:1,preferred:true,uncertain:false};expect(refusal(p)).toBeUndefined();
    c.preference={...c.preference,candidateIds:[randomUUID()]};expect(refusal(p)).toBe('approach_stated_preference_evidence_required');
  });
  it('completes a sector whose source gives the parking but states no walk (Praia da Adraga), with its verified verdict',()=>{
    const p=preparedDelivery(),sector=p.records.find(r=>r.id==='sector')!,parkingId=randomUUID(),evidenceIds=[randomUUID()];
    const parking=emptySourceFields('PARKING','Parking');parking.parentId='area';parking.sources=sector.fields.sources;parking.sectorIds=['sector'];
    parking.spatial={point:{type:'Point',coordinates:point(0)},footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds};
    p.records.push({id:parkingId,revision:1,aliases:[],replaces:[],fields:parking,evidenceIds});
    sector.fields.container!.access={complete:true,parkingIds:[parkingId],approachIds:[],missing:[]};
    expect(refusal(p)).toBe('complete_sector_access_required');
    sector.fields.approachNotStated={evidenceIds:[randomUUID()]};expect(refusal(p)).toBe('approach_not_stated_evidence_required');
    sector.fields.approachNotStated={evidenceIds};expect(refusal(p)).toBeUndefined();
  });
});

describe('delivery rules 5 and 6: complete climbs only',()=>{
  it('is the current rules version and accepts the complete fixture, under rules 5 too while the producer moves over',()=>{
    expect(CLIMB_RULES_VERSION).toBe(9);expect(refusal(preparedDelivery())).toBeUndefined();
    for(const version of [5,6,7,8,9] as const){const p=preparedDelivery();p.assembly.rulesVersion=version;expect(refusal(p)).toBeUndefined();}
  });
  it('names the rule for history, pending work and placeholder rocks',()=>{
    let p=preparedDelivery();p.assembly.rulesVersion=4;expect(refusal(p)).toBe('climb_preparation_rules_required');
    p=preparedDelivery();p.records.at(-1)!.fields.climb!.processing=[];expect(refusal(p)).toBe('climb_processing_not_allowed');
    p=preparedDelivery();p.records.at(-1)!.fields.climb!.processing=[{key:'k',element:'topo_render',status:'PENDING',reason:'Cleanup pending'}];
    expect(refusal(p)).toBe('climb_processing_not_allowed');
    p=preparedDelivery();const c=p.records.at(-1)!;c.fields.climb!.ownership='SECTOR';c.fields.climb!.rockId=null;c.fields.parentId='sector';
    p.records=p.records.filter(r=>r.id!=='rock');expect(RockSuiteClimbDeliverySchema.safeParse(p).success).toBe(true);
    expect(refusal(p)).toBe('climb_physical_rock_required');
  });
  it('accepts a genuine gap only with its verified omission, and never without whereabouts',()=>{
    let p=preparedDelivery();p.records.at(-1)!.fields.media=[];p.records.at(-1)!.fields.climb!.drawings=[];
    expect(refusal(p)).toBe('climb_missing_element_unverified');
    const assessmentId=randomUUID(),omission=(element:'photograph'|'line'|'location')=>({element,reason:'Not in the inspected guide',assessmentId,
      sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,evidenceSha256:sha('e')});
    p.records.at(-1)!.fields.climb!.omissions=[omission('photograph'),omission('line')];
    expect(refusal(p)).toBe('climb_missing_element_unverified');
    p.assembly.assessmentIds.push(assessmentId);expect(refusal(p)).toBeUndefined();
    p=preparedDelivery();const c=p.records.at(-1)!;c.fields.spatial={point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]};
    p.assembly.assessmentIds.push(assessmentId);c.fields.climb!.omissions=[omission('location')];
    expect(refusal(p)).toBe('climb_whereabouts_required');
  });
  it('keeps Valhalla comparisons mandatory; a classification is optional since rules 6 (the owner computes the ratings)',()=>{
    const line=[point(0),point(40,10),point(90,30)];
    let p=withApproach(line,'UNVERIFIED',[trace(0,2)]);expect(refusal(p)).toBeUndefined();
    p=withApproach(line,'UNVERIFIED',[trace(0,2)]);delete p.records.at(-1)!.fields.approachClassification;
    expect(refusal(p)).toBeUndefined();
    for(const comparisons of [undefined,[],[trace(0,2,'GUIDEBOOK',null)],[{...trace(0,2),chunkId:undefined}],[trace(1,2)],[trace(0,1),trace(2,3)]])
      expect(refusal(withApproach(line,'UNVERIFIED',comparisons as TraceComparison[]|undefined))).toBe('approach_trace_comparison_required');
    expect(refusal(withApproach(line,'UNVERIFIED',[trace(0,1),trace(1,2,'ALIGNED')]))).toBeUndefined();
  });
  it('fixes a connector to its Valhalla route: solid ROUTED path, or the exact dashed straight NO_ROUTE line',()=>{
    const routed=[point(0),point(5,1),point(20,4)],straight=[point(0),point(20,4)];
    expect(refusal(withApproach(routed,'UNVERIFIED',[route('ROUTED')],'OSM'))).toBeUndefined();
    expect(refusal(withApproach(routed,'UNVERIFIED',[route('ROUTED')],'GUIDEBOOK'))).toBe('approach_trace_comparison_required');
    expect(refusal(withApproach(straight,'ESTIMATED_CONNECTOR',[route('ROUTED')],'OSM'))).toBe('approach_trace_comparison_required');
    expect(refusal(withApproach(straight,'ESTIMATED_CONNECTOR',[route('NO_ROUTE')]))).toBeUndefined();
    expect(refusal(withApproach(routed,'ESTIMATED_CONNECTOR',[route('NO_ROUTE')]))).toBe('approach_trace_comparison_required');
    expect(refusal(withApproach(straight,'ESTIMATED_CONNECTOR',[route('NO_ROUTE'),trace(0,1)]))).toBe('approach_trace_comparison_required');
    expect(traceComparisonIssue({traceComparisons:[route('NO_ROUTE')],pathSections:undefined,line:null})).toBe('route_sections');
  });
  // Rules 7 (2.11.0; user 2026-11-21, Altos Picos): a ROUTED connector may begin and end with a route stub.
  it('lets a ROUTED connector carry route stubs around its one mapped section, and nothing else',()=>{
    const free=(classification:string,coordinates:[number,number][],kind='OSM')=>({mode:'FREE',coordinates,
      path:{classification,sources:[{kind}]}}) as never;
    const a=point(0),b=point(5,1),c=point(20,4),d=point(30,4),mapped=free('PHYSICAL_PATH',[b,c]),line={type:'LineString',coordinates:[a,b,c,d]} as never;
    const issue=(sections:never[])=>traceComparisonIssue({traceComparisons:[route('ROUTED')],pathSections:sections,line});
    expect(issue([free('ESTIMATED_CONNECTOR',[a,b]),mapped,free('ESTIMATED_CONNECTOR',[c,d])])).toBeUndefined();
    expect(issue([mapped,free('ESTIMATED_CONNECTOR',[c,d])])).toBeUndefined();
    expect(issue([free('ESTIMATED_CONNECTOR',[a,b]),mapped])).toBeUndefined();
    // A stub is a straight two-point piece at an end; the mapped section is one OSM path.
    expect(issue([free('ESTIMATED_CONNECTOR',[a,b,c]),free('PHYSICAL_PATH',[c,d])])).toBe('route_sections');
    expect(issue([mapped,free('PHYSICAL_PATH',[c,d])])).toBe('route_sections');
    expect(issue([free('ESTIMATED_CONNECTOR',[a,b]),free('ESTIMATED_CONNECTOR',[b,c])])).toBe('routed_geometry');
    expect(issue([free('ESTIMATED_CONNECTOR',[a,b]),free('PHYSICAL_PATH',[b,c],'GUIDEBOOK'),free('ESTIMATED_CONNECTOR',[c,d])])).toBe('routed_geometry');
    // NO_ROUTE stays exactly the one straight connector.
    expect(traceComparisonIssue({traceComparisons:[route('NO_ROUTE')],pathSections:[free('ESTIMATED_CONNECTOR',[a,b]),free('ESTIMATED_CONNECTOR',[b,d])],line})).toBe('route_sections');
  });
  it('accepts a PENDING_COMPLETION withdrawal, which needs no approval',()=>{
    const p=preparedDelivery(),w:RockSuiteClimbDelivery={...p,operation:'WITHDRAW',approvals:[],revision:2,previousRevisionId:randomUUID(),
      withdrawal:{kind:'PENDING_COMPLETION',requestId:randomUUID(),actorId:randomUUID(),reason:'Climb work is not complete'}};
    expect(validateCurrentClimbDelivery(w)).toEqual(w);
    expect(RockSuiteClimbDeliverySchema.safeParse({...w,withdrawal:{...w.withdrawal,kind:'LATER'}}).success).toBe(false);
  });
});

describe('the completion hold keeps people\'s work and hides the climb until it is complete again',()=>{
  it('hides a person-edited climb, keeps the edit, and restores it with the edit on top',()=>{
    const p=preparedDelivery(),c=p.records.at(-1)!,key='rocksuite:'+p.sourceId+':'+c.id;
    let state=newSourceRecord(c.id,{key,revision:1,withdrawn:false,fields:c.fields,claimIds:c.evidenceIds});
    state=editRecord(state,{mutationId:randomUUID(),expectedRevision:state.record.revision,patch:{description:'Start sitting on the left'},reset:[]});
    expect(state.record.description).toBe('Start sitting on the left');
    const withdrawn=contribute(state,{key,revision:2,withdrawn:true,fields:c.fields,claimIds:c.evidenceIds});
    expect(withdrawn.record.stage).not.toBe('ARCHIVED');
    const held=withCompletionHold(withdrawn,{requestId:randomUUID()});
    expect(held.record.stage).toBe('ARCHIVED');expect(held.corrections.description).toBe('Start sitting on the left');
    const back=withCompletionHold(contribute(held,{key,revision:3,withdrawn:false,fields:c.fields,claimIds:c.evidenceIds}),undefined);
    expect(back.pendingCompletion).toBeUndefined();expect(back.record.stage).not.toBe('ARCHIVED');
    expect(back.record.description).toBe('Start sitting on the left');
  });
});
describe('user rule 2026-11-20: trad and sport always are on cliffs',()=>{
  // "only bouldering problems get a physical boulder. trad and sport always are on cliffs" (Boulder Azul, Ponta Atlântica).
  const roped=(rockKind:'BOULDER'|'CLIFF',climbKind:'ROUTE'|'PITCH'|'PROBLEM'='ROUTE')=>{
    const p=preparedDelivery(),climb=p.records.find(r=>r.id==='climb')!,rock=p.records.find(r=>r.id==='rock')!;
    rock.fields={...rock.fields,kind:rockKind};
    if(climbKind!=='PROBLEM'){const base=emptySourceFields(climbKind,'Via');
      climb.fields={...base,parentId:climb.fields.parentId,sources:climb.fields.sources,spatial:climb.fields.spatial,media:climb.fields.media,
        climb:climb.fields.climb,stage:climb.fields.stage};}
    return p;
  };
  it('refuses a route or a pitch on a boulder with a named reason',()=>{
    expect(refusal(roped('BOULDER'))).toBe('climb_rock_kind_mismatch');
    expect(refusal(roped('BOULDER','PITCH'))).toBe('climb_rock_kind_mismatch');
  });
  it('lets a route on a cliff past this rule, and leaves a problem on a cliff alone',()=>{
    expect(refusal(roped('CLIFF'))).not.toBe('climb_rock_kind_mismatch');
    expect(refusal(roped('CLIFF','PROBLEM'))).not.toBe('climb_rock_kind_mismatch');
    expect(refusal(roped('BOULDER','PROBLEM'))).toBeUndefined();
  });
});
describe('user rule 2026-11-20 on every other write path',()=>{
  const r=(id:string,kind:string,parentId:string|null,stage='DEVELOPMENT_ADVANCED')=>({record:{id,kind,parentId,stage}});
  const map=(...rows:ReturnType<typeof r>[])=>new Map(rows.map(row=>[row.record.id,row]));
  it('refuses creating or moving a route or pitch onto a boulder, and turning a rock holding routes into a boulder',async()=>{
    const {routeOnBoulderWrite}=await import('../src/climbing/rock-kind.js');
    const current=map(r('boulder','BOULDER','sector'),r('cliff','CLIFF','sector'),r('route','ROUTE','cliff'));
    expect(routeOnBoulderWrite(current,map(r('new','ROUTE','boulder')))).toBe('new');
    expect(routeOnBoulderWrite(current,map(r('route','ROUTE','boulder')))).toBe('route');
    expect(routeOnBoulderWrite(current,map(r('pitch','PITCH','boulder')))).toBe('pitch');
    expect(routeOnBoulderWrite(current,map(r('cliff','BOULDER','sector')))).toBe('cliff');
    expect(routeOnBoulderWrite(current,map(r('new','ROUTE','cliff'),r('problem','PROBLEM','cliff')))).toBeUndefined();
  });
  it('still lets a route already on a misread boulder be edited, and its rock be corrected to a cliff',async()=>{
    const {routeOnBoulderWrite}=await import('../src/climbing/rock-kind.js');
    const current=map(r('azul','BOULDER','sector'),r('route','ROUTE','azul'));
    expect(routeOnBoulderWrite(current,map(r('route','ROUTE','azul')))).toBeUndefined();
    expect(routeOnBoulderWrite(current,map(r('azul','CLIFF','sector')))).toBeUndefined();
    expect(routeOnBoulderWrite(current,map(r('route','ROUTE','azul','ARCHIVED')))).toBeUndefined();
  });
});

describe('technical passages a source states (2.8.0)',()=>{
  const line=[point(0),point(40,10),point(90,30)];
  const passage=(evidenceId:string,at:ApproachCoordinate|null)=>({passageId:randomUUID(),kind:'RAPPEL' as const,
    position:{point:at,at:at?'ALONG' as const:'END' as const,precision:'APPROXIMATE' as const},verticalMetres:15,gear:{ropeMetres:40},
    committing:true,direction:'DOWN' as const,evidenceIds:[evidenceId],origin:'SOURCE' as const});
  it('accepts a positioned or unpositioned passage bound to the guide\'s evidence',()=>{
    const p=withApproach(line,'UNVERIFIED',[trace(0,2)]),approach=p.records.at(-1)!;
    approach.fields.approachPassages=[passage(approach.evidenceIds[0]!,point(40,12)),passage(approach.evidenceIds[0]!,null)];
    expect(refusal(p)).toBeUndefined();
  });
  it('refuses a passage without its evidence, off the walk, or not stated by the source',()=>{
    const p=withApproach(line,'UNVERIFIED',[trace(0,2)]),approach=p.records.at(-1)!;
    approach.fields.approachPassages=[passage(randomUUID(),point(40,12))];expect(refusal(p)).toBe('approach_passage_evidence_required');
    approach.fields.approachPassages=[passage(approach.evidenceIds[0]!,point(40,60))];expect(refusal(p)).toBe('approach_passage_off_walk');
    approach.fields.approachPassages=[{...passage(approach.evidenceIds[0]!,null),origin:'PERSON'}];expect(refusal(p)).toBe('approach_passage_origin');
  });
  it('scopes a passage to climbs of the approach\'s sector (2.8.3, "Para as vias 1 e 2 … rapel")',()=>{
    const p=withApproach(line,'UNVERIFIED',[trace(0,2)]),approach=p.records.at(-1)!;
    // The fixture's climb ids are not UUIDs; the owner-side test covers a named climb of the sector (approach-passages-gate).
    const segment=p.records.find(x=>x.fields.kind==='PATH_SEGMENT')!;
    approach.fields.approachPassages=[{...passage(approach.evidenceIds[0]!,null),climbIds:[segment.id]}];expect(refusal(p)).toBe('approach_passage_climb_scope');
    approach.fields.approachPassages=[{...passage(approach.evidenceIds[0]!,null),climbIds:[randomUUID()]}];expect(refusal(p)).toBeUndefined();   // owner checks it
  });
});
