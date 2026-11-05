import {describe,it,expect} from 'vitest';
import {convertLegacyExports,parseLegacyExport} from '../src/legacy-backfill.js';
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const header=(application:string)=>({type:'header',application,capturedAt:'2026-11-05T12:00:00Z',watermark:'1:1:',producerId:id(99)});
const exported=(application:'rockdev'|'rockdb',rows:{type:string;data:Record<string,unknown>}[])=>
  parseLegacyExport([header(application),...rows].map(r=>JSON.stringify(r)).join('\n'),application);
const container=(n:number,kind='SECTOR',parent:string|null=null)=>({type:'containers',data:{id:id(n),name:'Place '+n,kind,parent_id:parent,
  lifecycle:'DEVELOPMENT_ADVANCED',aggregate_revision:3,label_point:null,footprint:null}});
const empty=()=>exported('rockdb',[]);

describe('owner export migration',()=>{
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
    expect(problem.state.record).toMatchObject({name:'Corrected route name',parentId:id(2),grade:{system:'FONT',value:'6a'}});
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
});
