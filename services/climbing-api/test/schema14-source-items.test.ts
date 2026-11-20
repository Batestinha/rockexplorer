import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {sourceRecordContribution,type CurrentSourceFact} from '../src/source-record.js';
import {sourcePayload} from './source-fixtures.js';
import {evaluateImportPolicy,PARKING_PLAUSIBLE_METRES,PARKING_ROAD_METRES,PARKING_WAY_METRES} from '../src/import-policy.js';
import {planApproachTerminals} from '../src/approach-terminals.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../src/climbing/model.js';
import type {RecordState} from '../../../src/climbing/record-state.js';

function problemRows(...extra:{field:string;value:unknown}[]){
  const p=sourcePayload(),name=p.facts[0]!;
  const rows:CurrentSourceFact[]=[{sequence:1,receivedAt:'2026-11-10T12:00:00Z',fact:{...name,field:'name',value:'Tou a ver'}},
    ...extra.map((e,i)=>({sequence:i+2,receivedAt:'2026-11-10T12:01:00Z',fact:{...name,revisionId:randomUUID(),observationId:'x'+i,field:e.field,value:e.value}}))];
  return {key:'climbing_ingest:'+p.sourceId+':'+name.sourceSubjectId,sourceId:p.sourceId,subjectId:name.sourceSubjectId,kind:'PROBLEM' as const,parentId:'boulder',rows,established:true};
}
describe('guide name notes and unclear grades (2026-11-10)',()=>{
  it('turns a printed "CS" or "(trav)" note into the sit start or traverse characteristic, and an unknown note into nothing',()=>{
    const note=(printed:string,characteristic:string|null)=>({field:'source_name_note',value:{schemaVersion:1,printed,meaning:'m',characteristic,printedName:'Tou a ver '+printed}});
    const fields=sourceRecordContribution(problemRows(note('CS','SIT_START'),note('(trav)','TRAVERSE'),note('Desc.',null))).fields;
    expect(fields.characteristics.map(c=>c.key)).toEqual(['SIT_START','TRAVERSE']);
    expect(fields.name).toBe('Tou a ver');
  });
  it('shows no grade a reading called unclear until someone reviews it',()=>{
    const fields=sourceRecordContribution(problemRows({field:'grade',value:'7a'},{field:'source_grade_finding',value:{kind:'unclear',printed:'7a?',page:3}})).fields;
    expect(fields.grade).toBeNull();
    const overview=sourceRecordContribution(problemRows({field:'grade',value:'7c'},{field:'source_grade_finding',value:{kind:'overview',printed:'7b+',page:3,entryGrade:'7c'}})).fields;
    expect(overview.grade?.value).toBe('7c');
    expect(overview.sourceGradeFindings).toEqual([{kind:'overview',printed:'7b+',page:3,entryGrade:'7c'}]);
  });
});

describe('parking plausibility',()=>{
  const base=(id:string,kind:ClimbingRecord['kind'],extra:Partial<ClimbingRecord>={})=>ClimbingRecordSchema.parse({id,revision:1,kind,name:id,description:'',
    parentId:null,visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
  const imported=(record:ClimbingRecord):RecordState=>({record,createdByHuman:false,contributions:[{key:'k:'+record.id,revision:1,withdrawn:false,
    fields:(({id:_i,revision:_r,...f})=>f)(record),claimIds:[]}],corrections:{}});
  const point=(x:number,y:number)=>({point:{type:'Point' as const,coordinates:[x,y] as [number,number]},footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:20,evidenceIds:[]});
  it('holds a parking more than 5 km from every sector it serves, and keeps a near one',()=>{
    const sector=base('sector','SECTOR',{parentId:'area',spatial:point(-9,38.5)});
    const far=base('far','PARKING',{parentId:'area',sectorIds:['sector'],spatial:point(-9,38.56)});
    const near=base('near','PARKING',{parentId:'area',sectorIds:['sector'],spatial:point(-9,38.505)});
    const policy=evaluateImportPolicy(new Map([sector,far,near].map(r=>[r.id,imported(r)])));
    const of=(id:string)=>policy.findings.filter(f=>f.recordId===id&&f.code==='parking_far_from_sectors');
    expect(of('far')).toHaveLength(1);expect(of('far')[0]!.detail.nearestMetres).toBeGreaterThan(PARKING_PLAUSIBLE_METRES);
    expect(policy.held.get('far')).toContain('parking_far_from_sectors');
    expect(of('near')).toHaveLength(0);
  });
  it('lists a grade the reading reports for review, without holding the problem',()=>{
    const problem=base('p','PROBLEM',{parentId:'b',sourceGradeFindings:[{kind:'misread',printed:'V8',page:12,entryGrade:'7a'}]});
    const policy=evaluateImportPolicy(new Map([[problem.id,imported(problem)]]));
    expect(policy.findings.filter(f=>f.code==='grade_misread')).toHaveLength(1);
    expect(policy.held.get('p')??[]).not.toContain('grade_misread');
  });
  it('holds a parking too far from any way cars can use',()=>{
    const off=base('off','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:{distanceMetres:PARKING_ROAD_METRES+50,searchedMetres:1000,covered:true,networkReleaseId:'r'}});
    const none=base('none','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:{distanceMetres:null,searchedMetres:1000,covered:true,networkReleaseId:'r'}});
    const uncovered=base('uncovered','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:{distanceMetres:null,searchedMetres:1000,covered:false,networkReleaseId:'r'}});
    const on=base('on','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:{distanceMetres:12,searchedMetres:1000,covered:true,networkReleaseId:'r'}});
    const policy=evaluateImportPolicy(new Map([off,none,uncovered,on].map(r=>[r.id,imported(r)])));
    const held=(id:string)=>policy.held.get(id)??[];
    expect(held('off')).toContain('parking_off_road');expect(held('none')).toContain('parking_off_road');expect(held('on')).not.toContain('parking_off_road');expect(held('uncovered')).not.toContain('parking_off_road');
  });
  it('holds a parking more than 25 m from any road or path once that distance is measured (Sintra P2, user 2026-11-19)',()=>{
    const road=(way:number|null,drivable:number|null)=>({distanceMetres:drivable,searchedMetres:1000,covered:true,networkReleaseId:'r',wayDistanceMetres:way});
    const forest=base('forest','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:road(50,12)});
    const track=base('track','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:road(8,400)});
    const nothing=base('nothing','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:road(null,null)});
    const policy=evaluateImportPolicy(new Map([forest,track,nothing].map(r=>[r.id,imported(r)])));
    const held=(id:string)=>policy.held.get(id)??[];
    expect(held('forest')).toContain('parking_off_road');expect(held('nothing')).toContain('parking_off_road');expect(held('track')).not.toContain('parking_off_road');
    expect(PARKING_WAY_METRES).toBe(25);
  });
  it('never stores "no way" from a shard the run did not hold, and measures such a parking again',async()=>{
    // Place P1 lies ON the EN247-3 yet read "no way within 1 km": its shard was beyond the run's budget.
    const parking=base('p1','PARKING',{parentId:'area',spatial:point(-9,38.5),parkingRoad:{distanceMetres:null,searchedMetres:1000,covered:false,networkReleaseId:'release-1'}});
    let holds=false;
    const router={forLines:async()=>({binding:{releaseId:'release-1',manifestSha256:'a'.repeat(64)},route:()=>undefined,connect:()=>undefined,holds:()=>holds,
      nearest:(_p:unknown,_r:number,drivable:boolean)=>holds?{coordinate:[-9,38.50001] as [number,number],distanceMetres:drivable?1.2:1.2,highway:'secondary'}:undefined})} as never;
    const graph=new Map([[parking.id,imported(parking)]]);
    expect((await planApproachTerminals(graph,new Map(),router)).changed.size).toBe(0);
    // Dark (2.4.3 readers, e.g. Rockingest 3c's strict schema copy): the re-measure writes only fields 2.4.3 knows.
    holds=true;const dark=await planApproachTerminals(graph,new Map(),router);
    expect(dark.changed.get('p1')!.record.parkingRoad).toEqual({distanceMetres:1.2,searchedMetres:1000,covered:true,networkReleaseId:'release-1'});
    expect(JSON.stringify(dark.changed.get('p1'))).not.toContain('wayDistanceMetres');
    const plan=await planApproachTerminals(graph,new Map(),router,undefined,{wayDistance:true});
    expect(plan.changed.get('p1')!.record.parkingRoad).toEqual({distanceMetres:1.2,searchedMetres:1000,covered:true,networkReleaseId:'release-1',wayDistanceMetres:1.2});
  });
  it('asks only for each due parking\'s own shard, unmeasured and "no way" parkings first (11-20: Sintra starved by the budget)',async()=>{
    // As stored: the owner's measurement is a derivation.
    const at=(id:string,x:number,road?:Record<string,unknown>)=>({...base(id,'PARKING',{parentId:'area',spatial:point(x,38.5)}),road});
    const measured={distanceMetres:5,searchedMetres:1000,covered:true,networkReleaseId:'old'};
    const noWay={distanceMetres:null,searchedMetres:1000,covered:false,networkReleaseId:'release-1'};
    const graph=new Map([at('a-old',-9.1,measured),at('b-noway',-9.2,noWay),at('c-new',-9.3)].map(({road,...r})=>{const s=imported(r as never);
      return [r.id,road?{...s,derivations:{...s.derivations,parkingRoad:road}}:s] as [string,typeof s];}));
    const asked:unknown[][]=[];
    const router={forLines:async(lines:unknown[])=>{asked.push(lines);return {binding:{releaseId:'release-1',manifestSha256:'a'.repeat(64)},route:()=>undefined,
      connect:()=>undefined,holds:()=>true,nearest:()=>undefined};}} as never;
    await planApproachTerminals(graph,new Map(),router);
    // The release probe, then one request: each parking's own point, never a 2 km cross, the most urgent first.
    expect(asked[1]).toEqual([[[-9.3,38.5],[-9.3,38.5]],[[-9.2,38.5],[-9.2,38.5]],[[-9.1,38.5],[-9.1,38.5]]]);
  });
  it('uses the point lookup when the network offers it, never the routing selection (Serra de Sintra, 11-20)',async()=>{
    const parking=base('p1','PARKING',{parentId:'area',spatial:point(-9.4195,38.7784)});
    const lines=vi.fn(async()=>{throw Error('routing selection used for a parking');}),asked:unknown[]=[];
    const router={forLines:lines,forPoints:async(points:unknown[],radius:number)=>{asked.push([points,radius]);return {binding:{releaseId:'release-1',manifestSha256:'a'.repeat(64)},
      holds:()=>true,nearest:(_p:unknown,_r:number,drivable:boolean)=>({coordinate:[-9.4195,38.77841] as [number,number],distanceMetres:drivable?4:4,highway:'secondary'})};}} as never;
    const plan=await planApproachTerminals(new Map([['p1',imported(parking)]]),new Map(),router);
    expect(lines).not.toHaveBeenCalled();expect(asked).toEqual([[[],1000],[[[-9.4195,38.7784]],1000]]);
    expect(plan.changed.get('p1')!.record.parkingRoad).toEqual({distanceMetres:4,searchedMetres:1000,covered:true,networkReleaseId:'release-1'});
  });
  it('measures each parking against the pinned way network once, and again only when it changes',async()=>{
    const parking=base('park','PARKING',{parentId:'area',spatial:point(-9,38.5)});
    const router={forLines:async()=>({binding:{releaseId:'release-1',manifestSha256:'a'.repeat(64)},route:()=>undefined,connect:()=>undefined,
      nearest:(_p:unknown,_r:number,drivable:boolean)=>drivable?{coordinate:[-9,38.5003] as [number,number],distanceMetres:33.33,highway:'residential'}:undefined})} as never;
    const graph=new Map([[parking.id,imported(parking)]]);
    const plan=await planApproachTerminals(graph,new Map(),router);
    expect(plan.parkings).toEqual([{parkingId:'park',distanceMetres:33.3,covered:true}]);
    const next=plan.changed.get('park')!;expect(next.record.parkingRoad).toEqual({distanceMetres:33.3,searchedMetres:1000,covered:true,networkReleaseId:'release-1'});
    expect((await planApproachTerminals(new Map([['park',next]]),new Map(),router)).changed.size).toBe(0);
  });
});
describe('imported approach lines',()=>{
  it('never snap onto the owner\'s generated segments',async()=>{
    const {reusablePathSegments}=await import('../src/source-access.js');
    const {ClimbingRecordSchema:R}=await import('../../../src/climbing/model.js');
    const seg=(id:string)=>R.parse({id,revision:1,kind:'PATH_SEGMENT',name:id,description:'',parentId:'area',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:id==='owner',
      spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,
      sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:{type:'LineString',coordinates:[[0,0],[1,1]]}});
    const states=new Map<string,RecordState>([['person',{record:seg('person'),createdByHuman:true,contributions:[],corrections:{}}],
      ['owner',{record:seg('owner'),createdByHuman:false,generatedByOwner:true,contributions:[],corrections:{}}]]);
    expect(reusablePathSegments(states).map(s=>s.id)).toEqual(['person']);
  });
});
describe('guide maps capped on a merged place',()=>{
  it('lists the maps it dropped, with the reason',async()=>{
    const {ClimbingRecordSchema:R}=await import('../../../src/climbing/model.js');
    const map=(n:number)=>({id:'m'+n,kind:'SOURCE_MAP' as const,assetId:'m'+n,revision:1,problemIds:[],provider:'CATALOG' as const,status:'READY' as const,
      sha256:'a'.repeat(64),byteSize:10,mimeType:'image/jpeg',attribution:'p'+n,
      source:{sourceId:'11111111-1111-4111-8111-111111111111',sourceDocumentId:'22222222-2222-4222-8222-222222222222',mapId:'map-'+n,page:n,role:'PAGE' as const,crop:null,order:0}});
    const sector=R.parse({id:'s',revision:1,kind:'SECTOR',name:'s',description:'',parentId:'area',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
      spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[map(1),map(2),map(3)],
      establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
    const state={record:sector,createdByHuman:true,contributions:[],corrections:{},
      providerMedia:[1,2,3,4].map(n=>({provider:'CATALOG' as const,placeId:'s',revision:String(n),assetIds:['m'+n],media:[map(n)]}))};
    const f=evaluateImportPolicy(new Map([['s',state]])).findings.filter(x=>x.code==='source_maps_capped');
    expect(f).toHaveLength(1);expect(f[0]!.detail).toMatchObject({reason:'cap',kept:['map-1','map-2','map-3'],dropped:[{mapId:'map-4',id:'m4',page:4}]});
  });
});
describe('grade alternatives from the source',()=>{
  it('resolve "III ou IV" to the range 3/4, and alternatives it cannot order to no grade with a review finding',()=>{
    const alt=(values:string[])=>({field:'grade',value:{type:'source_alternatives',value:null,explanation:'A fonte apresenta «III ou IV».',alternatives:values.map(value=>({value,evidence:['x']}))}});
    const ranged=sourceRecordContribution(problemRows(alt(['III','IV']))).fields;
    expect(ranged.grade).toEqual({system:'Font',value:'3/4'});expect(ranged.sourceGradeFindings).toBeUndefined();
    const unclear=sourceRecordContribution(problemRows(alt(['A1','A2']))).fields;
    expect(unclear.grade).toBeNull();expect(unclear.sourceGradeFindings).toEqual([{kind:'unclear',printed:'A1 ou A2',page:null,entryGrade:null}]);
  });
});
