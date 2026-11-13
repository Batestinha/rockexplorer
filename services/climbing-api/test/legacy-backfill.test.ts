import {describe,it,expect} from 'vitest';
import {convertLegacyExports,parseLegacyExport} from '../src/legacy-backfill.js';
import {learningSupport} from '../../../src/climbing/learning.js';
import {contribute} from '../../../src/climbing/record-state.js';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const header=(application:string)=>({type:'header',application,capturedAt:'2026-11-05T12:00:00Z',watermark:'1:1:',producerId:id(99)});
const exported=(application:'rockdev'|'rockdb',rows:{type:string;data:Record<string,unknown>}[])=>
  parseLegacyExport([header(application),...rows].map(r=>JSON.stringify(r)).join('\n'),application);
const container=(n:number,kind='SECTOR',parent:string|null=null)=>({type:'containers',data:{id:id(n),name:'Place '+n,kind,parent_id:parent,
  lifecycle:'DEVELOPMENT_ADVANCED',aggregate_revision:3,label_point:null,footprint:null}});
const empty=()=>exported('rockdb',[]);

describe('owner export migration',()=>{
  it('imports the actual grouping policy and keeps automatic geometry separate from human corrections',()=>{
    const original={...container(1),data:{...container(1).data,grouping_mode:'AUTOMATIC',footprint_mode:'AUTOMATIC',source_kind:'DIRECT',name_components:['North','South']}};
    const policy={revision:7,sector_metres:60,area_metres:600,region_metres:6000,updated_at:'2026-11-05T12:00:00Z',actor_user_id:id(70)};
    const plan=convertLegacyExports(exported('rockdev',[original,{type:'groupingPolicies',data:policy}]),empty(),id(100));
    expect(plan.snapshot.groupingPolicy).toEqual({schemaVersion:1,revision:7,distances:{sectorMetres:60,areaMetres:600,regionMetres:6000},
      updatedAt:policy.updated_at,updatedBy:id(70)});
    expect(plan.snapshot.supportingOriginals.find(o=>o.id==='groupingPolicies:7')?.payload.data).toEqual(policy);
    const state=plan.snapshot.entries.find(e=>e.state.record.id===id(1))!.state;
    expect(state).toMatchObject({generatedByOwner:true,createdByHuman:false,
      derivations:{parentId:expect.any(String),spatial:{point:null,footprint:null},grouping:{membership:'AUTOMATIC',nameComponents:['North','South']}}});
    expect(state.corrections).not.toHaveProperty('spatial');expect(state.corrections).not.toHaveProperty('parentId');
    expect(state.record.name).toBe('Place 1');
  });
  it('preserves one problem when an undrawn identity acquires a topo and retains both original rows',()=>{
    const data=exported('rockdev',[container(1),{type:'boulders',data:{id:id(2),name:'Boulder',parent_place_id:id(1),
      location:{type:'Point',coordinates:[-9,38]},standalone_lifecycle:'DEVELOPMENT_ADVANCED'}},
      {type:'problems',data:{id:id(3),boulder_id:id(2),name:'Original route name',description:'Human description',revision:4,drawing_document_id:id(6)}},
      {type:'photoSubmissions',data:{id:id(4),boulder_id:id(2),source_kind:'DIRECT'}},
      {type:'photos',data:{id:id(5),submission_id:id(4),publication_state:'ACTIVE'}},
      {type:'drawings',data:{id:id(6),photo_id:id(5),state:'ACTIVE',lifecycle_revision:1}},
      {type:'topoLines',data:{id:id(3),drawing_document_id:id(6),state:'ACTIVE',problem_name:'Corrected route name',description:'Human description',
        metadata_revision:5,stable_code:'R000001',grade_system:'FONT',grade_value:'6a'}},
    ]);
    const plan=convertLegacyExports(data,empty(),id(100)),problem=plan.snapshot.entries.find(e=>e.state.record.id===id(3))!;
    expect(plan.receipt.originals).toBe(9);expect(plan.receipt.counts.PROBLEM).toBe(1);
    expect(problem.originals.map(o=>o.id)).toEqual(['problems:'+id(3),'topoLines:'+id(3)]);
    expect(problem.state.record).toMatchObject({name:'Corrected route name',parentId:id(2),grade:{system:'Font',value:'6A'}});
    expect(plan.snapshot.entries.find(e=>e.state.record.id===id(2))!.state.record.spatial)
      .toMatchObject({precision:'APPROXIMATE',horizontalUncertaintyMetres:null});
  });
  it('carries recorded aliases forward without reviving a retired container or stealing a landmark identity',()=>{
    const retired=container(3);Object.assign(retired.data,{tombstoned_at:'2026-11-05T11:00:00Z',parent_id:id(2)});
    const source=id(80),subject=id(81);
    const data=exported('rockdev',[container(1,'REGION'),container(2,'AREA',id(1)),retired,
      {type:'bindings',data:{source_id:source,source_subject_id:subject,record_id:id(3),withdrawn_at:'2026-11-05T11:00:00Z'}},
      {type:'areaAliases',data:{source_id:source,source_subject_id:subject,record_id:id(2)}},
      {type:'landmarks',data:{id:id(3),name:'Named landmark',source_id:source,source_subject_id:subject,parent_record_id:id(2),location:null}},
    ]);
    const plan=convertLegacyExports(data,empty(),id(100));
    expect(plan.aliases.get(source+':'+subject)).toBe(id(3));
    expect(plan.snapshot.entries.find(e=>e.state.record.id===id(2))!.state.record.kind).toBe('AREA');
    expect(plan.snapshot.entries.find(e=>e.state.record.id===id(3))!.state.record.kind).toBe('PLACE');
  });
  it('rejects missing relationship coverage and unknown export sections',()=>{
    expect(()=>convertLegacyExports(exported('rockdev',[container(1,'AREA',id(2))]),empty(),id(100))).toThrow(/relationship/);
    expect(()=>convertLegacyExports(exported('rockdev',[container(1),{type:'unexpected',data:{id:id(2)}}]),empty(),id(100))).toThrow(/Unsupported legacy/);
    expect(()=>parseLegacyExport(JSON.stringify(header('rockdb')),'rockdev')).toThrow();
  });
  it('retains measured uncertainty and never transfers it to a moved point',()=>{
    const location={type:'Point',coordinates:[-9,38]},rows=[container(1),
      {type:'boulders',data:{id:id(2),name:'Boulder',parent_place_id:id(1),location,geometry_revision:4,standalone_lifecycle:'DEVELOPMENT_ADVANCED'}},
      {type:'stageDecisions',data:{id:id(3),place_id:id(2),mutation_id:id(4),lifecycle:'DEVELOPMENT_ADVANCED',presence:'PRESENT',created_at:'2026-11-05T10:00:00Z'}},
      {type:'positionEvidence',data:{place_id:id(2),geometry_revision:4,mutation_id:id(5),location,horizontal_uncertainty_metres:120,created_at:'2026-11-05T11:00:00Z'}},
    ];
    const plan=convertLegacyExports(exported('rockdev',rows),empty(),id(100)),record=plan.snapshot.entries.find(e=>e.state.record.id===id(2))!;
    expect(record.originals.map(o=>o.id)).toContain(`positionEvidence:${id(2)}:4`);
    expect(learningSupport(record.state.record)).toMatchObject({object:{eligible:false},area:{eligible:true,region:{radiusMetres:120}}});
    rows[3]!.data={...rows[3]!.data,geometry_revision:3} as typeof rows[3]['data'];
    const moved=convertLegacyExports(exported('rockdev',rows),empty(),id(101)).snapshot.entries.find(e=>e.state.record.id===id(2))!;
    expect(learningSupport(moved.state.record)).toMatchObject({object:{eligible:false},area:{eligible:false}});
    expect(moved.originals.map(o=>o.id)).toContain(`positionEvidence:${id(2)}:3`);
  });
  it('retains a map annotation without inventing an established named climb',()=>{
    const source=id(30),subject=id(31),revision=id(32),observation=id(33);
    const db=exported('rockdb',[
      {type:'facts',data:{source_id:source,source_subject_id:subject,revision_id:revision,sequence:1,
        subject_kind:'problem',field:'map_position',operation:'upsert',visibility:'MEMBERS',received_at:'2026-11-05T11:00:00Z',
        fact:{value:{type:'topo_feature',kind:'map_marker',label:'15'}}}},
      {type:'heads',data:{source_id:source,observation_id:observation,revision_id:revision}},
    ]);
    const plan=convertLegacyExports(exported('rockdev',[]),db,id(100)),record=plan.snapshot.entries[0]!;
    expect(record.state.record).toMatchObject({stage:'ARCHIVED',visibility:'PUBLIC'});
    expect(record.originals).toHaveLength(2);
  });
  it('retains authored path sections and the owning sector preference',()=>{
    const section={mode:'FREE',coordinates:[[-9,38],[-9.001,38.001]]};
    const plan=convertLegacyExports(exported('rockdev',[container(1),{type:'approaches',data:{id:id(2),payload:{
      approachId:id(2),name:'Approach',parkingId:null,segments:[{segmentId:id(3),revision:2,sections:[section]}],
      paths:[{pathId:id(4),segmentIds:[id(3)],notes:'Stay on the marked path',characteristics:[],geometryRevision:2}],
      owners:[{pathId:id(4),sectorId:id(1),preferred:true,preferenceTier:1,preferenceRevision:3}],
    }}}]),empty(),id(100));
    expect(plan.snapshot.entries.find(e=>e.state.record.id===id(3))!.state.record.pathSections).toEqual([section]);
    expect(plan.snapshot.entries.find(e=>e.state.record.id===id(4))!.state.record.approachPreference).toEqual({preferred:true,tier:1,revision:3});
  });
  it('distinguishes source text from human corrections and never attributes editor media to a guidebook',()=>{
    const source=id(30),subject=id(31),gradeRevision=id(32),descriptionRevision=id(33);
    const evidence=(field:string,value:unknown,sequence:number,revision:string)=>[
      {type:'facts',data:{source_id:source,source_subject_id:subject,revision_id:revision,sequence,
        subject_kind:'problem',field,operation:'upsert',visibility:'MEMBERS',received_at:'2026-11-05T11:00:00Z',fact:{value}}},
      {type:'heads',data:{source_id:source,observation_id:revision,revision_id:revision}},
    ];
    const db=exported('rockdb',[...evidence('grade','6b+',2,gradeRevision),...evidence('description','Source correction',3,descriptionRevision)]);
    const rows=[container(1,'BOULDER',id(3)),{type:'problems',data:{id:id(2),boulder_id:id(1),name:'Human name',description:'Old source text',grade:'7a+',revision:1}},
      {type:'bindings',data:{source_id:source,source_subject_id:subject,record_id:id(2),baseline:{name:'Printed name',description:'Old source text',grade:'7a+'}}},container(3)];
    const state=convertLegacyExports(exported('rockdev',rows),db,id(100)).snapshot.entries.find(e=>e.state.record.id===id(2))!.state;
    expect(state.record).toMatchObject({name:'Human name',description:'Source correction',grade:{system:'Font',value:'6B+'}});
    expect(state.corrections).not.toHaveProperty('description');expect(state.corrections).not.toHaveProperty('grade');
    expect(state.contributions[0]!.fields).toMatchObject({media:[],characteristics:[]});
    expect(state.contributions[0]!.fields).not.toHaveProperty('presentation');
    const incoming={...state.contributions[0]!,revision:state.contributions[0]!.revision+1,fields:{...state.contributions[0]!.fields,description:'Another correction'}};
    expect(contribute(state,incoming).record).toMatchObject({name:'Human name',description:'Another correction'});
    rows[1]!.data.description='Human explanation';
    const human=convertLegacyExports(exported('rockdev',rows),db,id(101)).snapshot.entries.find(e=>e.state.record.id===id(2))!.state;
    expect(contribute(human,incoming).record.description).toBe('Human explanation');
  });
  it('allows a withdrawn source-only identity to return without fabricated editor overrides',()=>{
    const source=id(30),subject=id(31),revision=id(32);
    const db=exported('rockdb',[
      {type:'facts',data:{source_id:source,source_subject_id:subject,revision_id:revision,sequence:2,
        subject_kind:'sector',field:'name',operation:'retract',visibility:'MEMBERS',received_at:'2026-11-05T11:00:00Z',fact:{value:null}}},
      {type:'heads',data:{source_id:source,observation_id:revision,revision_id:revision}},
    ]);
    const entry=convertLegacyExports(exported('rockdev',[]),db,id(100)).snapshot.entries.find(e=>e.state.contributions.length)!;
    expect(entry.state.record.stage).toBe('ARCHIVED');expect(entry.state.corrections).toEqual({});
    const previous=entry.state.contributions[0]!;
    const restored=contribute(entry.state,{...previous,revision:3,withdrawn:false,fields:{...previous.fields,
      name:'Restored source sector',stage:'DEVELOPMENT_ADVANCED',visibility:'PUBLIC'}});
    expect(restored.record).toMatchObject({id:entry.state.record.id,name:'Restored source sector',stage:'DEVELOPMENT_ADVANCED'});
  });
});
