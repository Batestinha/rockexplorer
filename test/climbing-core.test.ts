import {describe,it,expect} from 'vitest';
import {assertClimbingGraph,accessParentId,ClimbingRecordSchema,PARENT_KINDS,type ClimbingRecord} from '../src/climbing/model.js';
import {contribute,editRecord,observeRecord,newSourceRecord,type Contribution} from '../src/climbing/record-state.js';
import {learningEligibility,learningExamples,learningSupport,stageLearningEvidence} from '../src/climbing/learning.js';
import {validateCoreSourceClaim} from '../src/climbing/source-claims.js';

const mutationId='11111111-1111-4111-8111-111111111111';
function record(id='boulder',kind:ClimbingRecord['kind']='BOULDER'):ClimbingRecord{return ClimbingRecordSchema.parse({
  id,revision:1,kind,name:'Example',description:'',parentId:kind==='BOULDER'?'sector':null,visibility:'MEMBERS',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:{type:'Point',coordinates:[-8,40]},footprint:null,horizontalUncertaintyMetres:2,precision:'PRECISE',evidenceIds:['observation']},
  sources:[],characteristics:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
  establishment:[{id:'observation',origin:'SOURCE',independent:true,scannerDerived:false,uncertain:false,withdrawn:false,presence:'PRESENT',
    position:{type:'Point',coordinates:[-8,40]},horizontalUncertaintyMetres:2,citationId:'citation',revision:1}],
});}
function contribution(revision=1,name='Book name'):Contribution{const {id:_id,revision:_revision,...fields}=record();
  return {key:'source:subject',revision,withdrawn:false,fields:{...fields,name,sources:[{sourceId:'source',subjectId:'subject'}]},claimIds:['claim-'+revision]};}
const edit=(expectedRevision:number,patch:Record<string,unknown>)=>({mutationId,expectedRevision,patch,reset:[]}) as Parameters<typeof editRecord>[1];

describe('one effective record',()=>{
  it('records real field evidence without copying source claims into human corrections',()=>{
    const first=newSourceRecord('native-id',contribution()),time=Date.parse('2026-11-06T01:00:00Z');
    const observation={origin:'FIELD' as const,presence:'PRESENT' as const,position:{type:'Point' as const,coordinates:[-8,40] as [number,number]},
      horizontalUncertaintyMetres:200,containingArea:null,observedAt:'2026-11-05T12:00:00Z',stage:'DEVELOPMENT_ADVANCED' as const};
    const observed=observeRecord(first,{mutationId,expectedRevision:1,observation},'opaque-human',time,'field:one');
    expect(observed.corrections.establishment).toHaveLength(1);
    expect(observed.corrections.establishment![0]).toMatchObject({origin:'FIELD',revision:time,citationId:'actor:opaque-human:observed:2026-11-05T12:00:00Z'});
    expect(learningSupport(observed.record)).toMatchObject({object:{eligible:false},area:{eligible:true,region:{radiusMetres:200}}});
    const retained=contribute(observed,{...contribution(2),withdrawn:true});
    expect(retained.record.establishment.map(e=>e.id)).toEqual(['field:one']);
    const unknown=observeRecord(retained,{mutationId,expectedRevision:retained.record.revision,observation:{...observation,presence:'UNKNOWN',stage:undefined}},'opaque-human',time+1,'field:two');
    expect(learningSupport(unknown.record)).toMatchObject({object:{eligible:false},area:{eligible:false}});
    expect(()=>observeRecord(first,{mutationId,expectedRevision:0,observation},'opaque-human',time,'field:three')).toThrow(/record changed/u);
  });
  it('preserves a human correction through source changes, replay and withdrawal',()=>{
    const first=newSourceRecord('native-id',contribution());
    const corrected=editRecord(first,edit(1,{name:'Field name'}));
    const incoming=contribute(corrected,contribution(2,'New book name'));
    expect(incoming.record).toMatchObject({id:'native-id',name:'Field name',revision:3});
    expect(contribute(incoming,contribution(2,'New book name'))).toBe(incoming);
    const withdrawn=contribute(incoming,{...contribution(3),withdrawn:true});
    expect(withdrawn.record).toMatchObject({id:'native-id',name:'Field name',visibility:'PRIVATE',stage:'POTENTIAL_UNVISITED',establishment:[],spatial:{point:null}});
  });
  it('distinguishes resetting to a source from explicitly clearing a field',()=>{
    let state=newSourceRecord('native-id',contribution());
    state=editRecord(state,edit(1,{grade:null,description:'Field notes'}));
    const c=contribution(2);c.fields.description='Book notes';state=contribute(state,c);
    expect(state.record.description).toBe('Field notes');
    state=editRecord(state,{mutationId,expectedRevision:3,patch:{},reset:['description']});
    expect(state.record.description).toBe('Book notes');
  });
  it('keeps independently confirmed development evidence when its source is withdrawn',()=>{
    const first=newSourceRecord('native-id',contribution()),human=record();
    human.establishment[0]={...human.establishment[0]!,id:'field-confirmation',origin:'DEVELOPMENT',citationId:'human-stage-decision',revision:2};
    const corrected=editRecord(first,edit(1,{stage:human.stage,spatial:human.spatial,establishment:human.establishment}));
    const withdrawn=contribute(corrected,{...contribution(2),withdrawn:true});
    expect(withdrawn.record.establishment).toEqual(human.establishment);
    expect(learningEligibility(withdrawn.record)).toMatchObject({eligible:true,evidence:{id:'field-confirmation'}});
  });
  it('refreshes source observations alongside independent development observations',()=>{
    const first=newSourceRecord('native-id',contribution()),human={...record().establishment[0]!,id:'field-confirmation',origin:'DEVELOPMENT' as const};
    const corrected=editRecord(first,edit(1,{establishment:[human]}));
    const incoming=contribution(2);incoming.fields.establishment=[{...incoming.fields.establishment[0]!,id:'updated-source',horizontalUncertaintyMetres:150}];
    const next=contribute(corrected,incoming);
    expect(next.record.establishment.map(e=>e.id)).toEqual(['field-confirmation','updated-source']);
    expect(next.record.establishment.find(e=>e.id==='updated-source')!.horizontalUncertaintyMetres).toBe(150);
    expect(contribute(next,{...incoming,revision:3,withdrawn:true}).record.establishment).toEqual([human]);
  });
  it('rejects stale edits, source regressions and changing an already delivered revision',()=>{
    const state=newSourceRecord('native-id',contribution(3));
    expect(()=>editRecord(state,edit(0,{name:'Lost update'}))).toThrow(/record changed/u);
    expect(()=>contribute(state,contribution(2))).toThrow(/older/u);
    expect(()=>contribute(state,contribution(3,'Different bytes'))).toThrow(/cannot change/u);
  });
  it('does not declassify protected evidence when a visibility field is edited',()=>{
    const c=contribution();c.fields.visibility='PRIVATE';
    const state=editRecord(newSourceRecord('native-id',c),edit(1,{visibility:'PUBLIC'}));
    expect(state.record.visibility).toBe('PRIVATE');
  });
});

describe('origin independent learning',()=>{
  it.each(['SOURCE','FIELD','DEVELOPMENT'] as const)('uses a precise independent %s observation',origin=>{
    const place=record();place.establishment[0]!.origin=origin;expect(learningEligibility(place).eligible).toBe(true);
  });
  it('keeps approximate places advanced without turning them into precise labels',()=>{
    const place=record();place.spatial.precision='APPROXIMATE';place.spatial.horizontalUncertaintyMetres=1000;
    place.establishment[0]!.horizontalUncertaintyMetres=1000;
    expect(learningEligibility(place)).toEqual({eligible:false,reason:'POSITION_APPROXIMATE'});
    expect(learningSupport(place).area).toMatchObject({eligible:true,kind:'AREA_PRESENCE',meaning:'AT_LEAST_ONE_PRESENT',instanceLabels:'UNKNOWN',
      region:{type:'POSITION_UNCERTAINTY',radiusMetres:1000}});
    expect(place.stage).toBe('DEVELOPMENT_ADVANCED');
  });
  it('never turns a sketch arrangement into an area bag',()=>{
    const place=record();place.spatial.precision='SKETCH';place.spatial.horizontalUncertaintyMetres=1000;
    place.establishment[0]!.horizontalUncertaintyMetres=1000;
    expect(learningEligibility(place)).toEqual({eligible:false,reason:'POSITION_APPROXIMATE'});
    expect(learningSupport(place).area).toEqual({eligible:false,reason:'POSITION_SKETCH'});
    place.spatial.precision='APPROXIMATE';
    expect(learningSupport(place).area).toMatchObject({eligible:true,region:{type:'POSITION_UNCERTAINTY',radiusMetres:1000}});
  });
  it('uses a stated containing polygon even when an individual coordinate is unknown',()=>{
    const place=record();place.spatial.point=null;place.spatial.precision='UNKNOWN';place.spatial.horizontalUncertaintyMetres=null;
    place.establishment[0]!.position=null;place.establishment[0]!.horizontalUncertaintyMetres=null;
    place.establishment[0]!.containingArea={type:'Polygon',coordinates:[[[-8,40],[-7.998,40],[-7.998,40.002],[-8,40]]]};
    const support=learningSupport(place);expect(support.object.eligible).toBe(false);expect(support.area).toMatchObject({eligible:true,region:{type:'STATED_AREA'}});
  });
  it('uses a bounded established bouldering area without inventing individual boulder coordinates',()=>{
    const place=record('sector','SECTOR'),observation=place.establishment[0]!;
    observation.containingArea={type:'Polygon',coordinates:[[[-8,40],[-7.998,40],[-7.998,40.002],[-8,40]]]};
    expect(learningSupport(place).area.eligible).toBe(false);
    observation.boulderingPresence='AT_LEAST_ONE';
    expect(learningSupport(place)).toMatchObject({object:{eligible:false},area:{eligible:true,meaning:'AT_LEAST_ONE_PRESENT',instanceLabels:'UNKNOWN'}});
    observation.containingArea=null;expect(learningSupport(place).area.eligible).toBe(false);
    place.kind='PARKING';expect(learningSupport(place).area.eligible).toBe(false);
  });
  it('retains a current area measurement when its display marker moves inside it, but respects later absence',()=>{
    const place=record('sector','SECTOR'),boundary={...place.establishment[0]!,boulderingPresence:'AT_LEAST_ONE' as const,
      containingArea:{type:'Polygon' as const,coordinates:[[[-8,40],[-7.998,40],[-7.998,40.002],[-8,40.002],[-8,40]]] as [number,number][][]}};
    place.spatial.point={type:'Point',coordinates:[-7.999,40.001]};
    place.establishment=[boundary,{...boundary,id:'newer-unlocated',revision:2,position:null,containingArea:null}];
    expect(learningSupport(place).area).toMatchObject({eligible:true,evidence:{id:boundary.id}});
    place.establishment.push({...boundary,id:'absence',revision:3,presence:'ABSENT'});
    expect(learningSupport(place).area.eligible).toBe(false);
    place.establishment.pop();place.spatial.point.coordinates=[-7.99,40.01];
    expect(learningSupport(place).area.eligible).toBe(false);
  });
  it('does not invent an uncertainty area or retain one after withdrawal',()=>{
    const place=record();place.spatial.horizontalUncertaintyMetres=null;place.establishment[0]!.horizontalUncertaintyMetres=null;
    expect(learningSupport(place).area.eligible).toBe(false);
    place.establishment[0]!.horizontalUncertaintyMetres=200;place.establishment[0]!.withdrawn=true;
    expect(learningSupport(place).area.eligible).toBe(false);
  });
  it('uses advanced stage for automatic positives and preserves explicit busted negatives',()=>{
    expect(stageLearningEvidence('POTENTIAL_UNVISITED','PRESENT',2)).toBe(false);
    expect(stageLearningEvidence('DEVELOPMENT_STARTED','PRESENT',2)).toBe(false);
    expect(stageLearningEvidence('DEVELOPMENT_ADVANCED','PRESENT',2)).toBe(true);
    expect(stageLearningEvidence('BUSTED','ABSENT',2)).toBe(true);
    expect(stageLearningEvidence('DEVELOPMENT_ADVANCED','PRESENT',null)).toBe(false);
    expect(stageLearningEvidence('DEVELOPMENT_ADVANCED','PRESENT',100)).toBe(false);
  });
  it('rejects unknown accuracy, unconfirmed predictions, early development and withdrawn observations',()=>{
    const unknown=record();unknown.spatial.horizontalUncertaintyMetres=null;expect(learningEligibility(unknown).eligible).toBe(false);
    const prediction=record();prediction.establishment[0]!.scannerDerived=true;expect(learningEligibility(prediction).eligible).toBe(false);
    const early=record();early.stage='DEVELOPMENT_STARTED';expect(learningEligibility(early).eligible).toBe(false);
    const withdrawn=record();withdrawn.establishment[0]!.withdrawn=true;expect(learningEligibility(withdrawn).eligible).toBe(false);
  });
  it('allows independent confirmation of a scanner discovery, and detects subsequent movement',()=>{
    const place=record();place.establishment.unshift({...place.establishment[0]!,id:'prediction',origin:'SCANNER',scannerDerived:true,independent:false,revision:0});
    expect(learningEligibility(place).eligible).toBe(true);
    place.spatial.point!.coordinates=[-8.1,40];expect(learningEligibility(place)).toEqual({eligible:false,reason:'POSITION_CHANGED'});
  });
  it('counts a physical identity once and removes superseded positives',()=>{
    const first=record(),latest=structuredClone(first);latest.revision=2;latest.stage='BUSTED';
    expect(learningExamples([first,first])).toHaveLength(1);expect(learningExamples([first,latest])).toEqual([]);
  });
});

describe('access ownership and reusable segments',()=>{
  const parents=()=>[record('region','REGION'),{...record('area','AREA'),parentId:'region'}];
  const sector=()=>({...record('sector','SECTOR'),parentId:'area'});
  const segment=()=>({...record('segment','AREA'),kind:'PATH_SEGMENT' as const,line:{type:'LineString' as const,coordinates:[[-8,40],[-8.1,40]] as [number,number][]}});
  const approach=(id:string,sectorId:string,parentId:string|null='area')=>({...record(id,'AREA'),kind:'APPROACH' as const,sectorId,parentId,segmentIds:['segment']});
  it('allows two single owner approaches to share their entire path',()=>{
    const other={...sector(),id:'other'};
    expect(()=>assertClimbingGraph([...parents(),sector(),other,segment(),approach('first','sector'),approach('second','other')])).not.toThrow();
    expect(()=>assertClimbingGraph([...parents(),sector(),segment(),approach('first','sector',null)])).not.toThrow();
  });
  it('keeps approaches and parking beside their sector, under its area or region, never inside it',()=>{
    expect(()=>assertClimbingGraph([...parents(),sector(),segment(),approach('first','sector','sector')])).toThrow(/beside their sector/u);
    expect(()=>assertClimbingGraph([...parents(),sector(),{...record('parking','PARKING'),parentId:'sector',sectorIds:['sector']}])).toThrow(/beside their sector/u);
    expect(()=>assertClimbingGraph([...parents(),sector(),{...record('parking','PARKING'),parentId:'region',sectorIds:['sector']}])).not.toThrow();
    expect(PARENT_KINDS.APPROACH).toEqual(['REGION','AREA']);expect(PARENT_KINDS.PARKING).toEqual(['REGION','AREA']);
    const graph=new Map([...parents(),sector()].map(r=>[r.id,r]));
    expect(accessParentId('sector',id=>graph.get(id))).toBe('area');
    graph.set('area',{...graph.get('area')!,kind:'SEARCH_AREA'});
    expect(accessParentId('sector',id=>graph.get(id))).toBe('region');
    expect(accessParentId('missing',id=>graph.get(id))).toBeNull();
  });
  it('rejects multiple complete approach owners, orphan boulders and hierarchy cycles',()=>{
    expect(()=>ClimbingRecordSchema.parse({...approach('first','sector'),sectorIds:['sector','other']})).toThrow();
    expect(()=>assertClimbingGraph([record()])).toThrow(/relationship/u);
    expect(()=>assertClimbingGraph([{...record('one','REGION'),parentId:'two'},{...record('two','REGION'),parentId:'one'}])).toThrow(/top-level/u);
  });
  it('keeps parking links many to many',()=>{
    const p={...record('parking','PARKING'),sectorIds:['sector','other']};
    expect(()=>assertClimbingGraph([...parents(),sector(),{...sector(),id:'other'},p])).not.toThrow();
  });
});

describe('structured source claims',()=>{
  it('accepts the ingestion shape and applies characteristics to their actual subject',()=>{
    expect(()=>validateCoreSourceClaim('sector','served_by_parking',{schemaVersion:1,parking:{name:'Lower lot',point:[-8,40],where:null},evidence:'Page 4'})).not.toThrow();
    const highball={schemaVersion:1,key:'HIGHBALL',valueSchemaVersion:1,value:{heightMetres:8},evidence:'Page 5'};
    expect(()=>validateCoreSourceClaim('problem','characteristic',highball)).not.toThrow();
    expect(()=>validateCoreSourceClaim('sector','characteristic',highball)).toThrow(/does not apply/u);
  });
  it('rejects invented ownership and invalid measured tide limits',()=>{
    expect(()=>validateCoreSourceClaim('boulder','served_by_parking',{})).toThrow(/sector/u);
    expect(()=>validateCoreSourceClaim('sector','characteristic',{schemaVersion:1,key:'TIDE_DEPENDENT',valueSchemaVersion:1,value:{maximumUsableHeightMetres:2},evidence:'Guide'})).toThrow(/reference station/u);
  });
});
