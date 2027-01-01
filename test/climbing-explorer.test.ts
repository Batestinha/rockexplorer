import {describe,it,expect} from 'vitest';
import assert from 'node:assert/strict';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,ClimbingExplorerItemSchema,ClimbingExplorerQuerySchema,explorerReference,explorerRelated} from '../src/climbing/explorer.js';

function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
    generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:kind==='APPROACH'?'sector':null,parkingId:null,segmentIds:[],
    line:kind==='PATH_SEGMENT'?{type:'LineString',coordinates:[[0,0],[1,0]]}:null});
}
function fixture(){
  const region=record('region','REGION'),sector=record('sector','SECTOR','region'),other=record('other','SECTOR','region'),
    boulder=record('boulder','BOULDER','sector'),problem=record('problem','PROBLEM','boulder'),
    parking={...record('parking','PARKING'),sectorIds:['sector','other']},segment={...record('segment','PATH_SEGMENT'),
      line:{type:'LineString' as const,coordinates:[[0,0],[1,0]] as [number,number][]}},
    approach={...record('approach','APPROACH','region'),sectorId:'sector',parkingId:'parking',segmentIds:['segment'],
      // The owner stored where the walk first enters the sector (approach-terminal); the explorer draws that.
      approachTerminal:{outcome:'CROSSED' as const,cut:{segment:0,at:[0.7,0] as [number,number]},extensionId:null,route:null,gapMetres:null,outlineSha256:'c'.repeat(64)}};
  problem.grade={system:'FONT',value:'6A'};
  sector.spatial.footprint={type:'Polygon',coordinates:[[[0.7,-0.1],[1.1,-0.1],[1.1,0.1],[0.7,0.1],[0.7,-0.1]]]};
  const records=[region,sector,other,boulder,problem,parking,segment,approach];
  const aliases=new Map([['old-problem','problem'],['old-sector','sector'],['rockdev:project:problem','problem']]);
  return {records,aliases,index:new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'7')};
}
describe('shared climbing explorer',()=>{
  it('uses current canonical problem text while retaining the exact rendered topo numbering',()=>{
    const {records,aliases}=fixture(),boulder=records.find(r=>r.id==='boulder')!,problem=records.find(r=>r.id==='problem')!;
    problem.name='Current name';
    boulder.media=[{id:'drawing',kind:'TOPO',assetId:'drawing',status:'READY',revision:1,problemIds:['problem'],
      presentation:{schemaVersion:1,photoId:'00000000-0000-4000-8000-000000000001',documentId:'00000000-0000-4000-8000-000000000002',
        revisionId:'00000000-0000-4000-8000-000000000003',sha256:'a'.repeat(64),
        routes:[{problemId:'problem',number:3,color:'#ffffff',labelDrawn:true,name:'Stale provider name',grade:'FONT 4'}]}}];
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'8');
    expect(index.item('boulder')!.details.topoPresentations).toMatchObject({drawing:{routes:[{number:3,name:'Current name',grade:'FONT 6A'}]}});
    problem.verification={unverified:[{field:'grade',reason:'DOUBTFUL',sourceIds:['source'],since:'2026-12-05T00:00:00Z'}]};
    const marked=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'9');
    expect(marked.item('boulder')!.details.topoPresentations).toMatchObject({drawing:{routes:[{number:3,name:'Current name',grade:null}]}});
    expect(marked.item('problem')!.details).toMatchObject({gradeValue:'6A',verification:problem.verification});
  });
  it('shows the guide\'s printed number and a grade without a stated system as its value alone',()=>{
    const {records,aliases}=fixture(),boulder=records.find(r=>r.id==='boulder')!,problem=records.find(r=>r.id==='problem')!;
    problem.grade={system:'UNSPECIFIED',value:'7b'};
    boulder.media=[{id:'drawing',kind:'TOPO',assetId:'drawing',status:'READY',revision:1,problemIds:['problem'],
      presentation:{schemaVersion:1,photoId:'00000000-0000-4000-8000-000000000001',documentId:'00000000-0000-4000-8000-000000000002',
        revisionId:'00000000-0000-4000-8000-000000000003',sha256:'a'.repeat(64),
        routes:[{problemId:'problem',number:3,label:'1',color:'#ffffff',labelDrawn:true,name:null,grade:null}]}}];
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'8');
    expect(index.item('boulder')!.details.topoPresentations).toMatchObject({drawing:{routes:[{number:3,label:'1',grade:'7b'}]}});
  });
  it('resolves saved links, paths and child counts to one identity',()=>{
    const {index}=fixture(),item=index.item('old-problem')!;
    expect(ClimbingExplorerItemSchema.parse(item)).toMatchObject({id:'problem',kind:'PROBLEM',details:{gradeValue:'6A'},source:'ROCKDEV'});
    expect(item.path.map(p=>p.id)).toEqual(['region','sector','boulder','problem']);
    expect(index.item('boulder')).toMatchObject({kind:'BOULDER',hasChildren:true,hasProblems:true});
    // Access serving the sector is within it, although it lives beside it under the sector's parent.
    expect(index.page({within:'old-sector'}).items.map(i=>i.id).sort()).toEqual(['approach','boulder','parking','problem','sector']);
    expect(index.page({within:'unavailable'})).toMatchObject({items:[],total:0,unlocated:0});
    expect(index.aliasesFor('old-problem')).toEqual(['old-problem','problem','rockdev:project:problem']);
  });
  it('shares parking, gives approaches one owner and clips only their displayed line',()=>{
    const {index,records}=fixture();
    expect(index.page({related:'other'}).items.map(i=>i.id)).toEqual(['parking']);
    expect(index.page({related:'sector'}).items.map(i=>i.id)).toEqual(['approach','boulder','parking']);
    const geometry=index.item('approach')?.geometry;
    expect(geometry?.type).toBe('LineString');
    if(geometry?.type==='LineString'){expect(geometry.coordinates[0]).toEqual([0,0]);expect(geometry.coordinates[1]![0]).toBeCloseTo(0.7,12);}
    expect(records.find(r=>r.id==='segment')?.line?.coordinates).toEqual([[0,0],[1,0]]);
    expect(index.page({}).items.some(i=>i.kind==='PATH_SEGMENT')).toBe(false);
  });
  it('exports a selected standalone path with ancestors without adding segments to browse',()=>{
    const records=[record('root','REGION'),record('trail','PATH_SEGMENT','root'),record('peer','PATH_SEGMENT','root')];
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),
      new Map([['old-trail','trail']]),'paths');
    const exact={within:'trail'};
    expect(index.page(exact).items).toEqual([]);
    expect(index.snapshot({}).items.map(row=>row.id)).toEqual(['root']);
    expect(index.page({within:'root'}).items.map(row=>row.id)).toEqual(['root']);
    expect(index.snapshot({within:'root'}).items.map(row=>row.id)).toEqual(['peer','root','trail']);
    const saved=index.snapshot(exact);
    expect(saved.items.map(row=>row.id)).toEqual(['root','trail']);
    expect(saved.items[1]?.geometry).toEqual(records[1]?.line);
    expect(saved.coverage.kind).toBeUndefined();
    const first=index.exportPage({within:'old-trail',limit:1});
    expect(first).toMatchObject({total:2,next:1,items:[{id:'root'}]});
    expect(index.exportPage({...exact,offset:1,limit:1})).toMatchObject({next:null,items:[{id:'trail'}]});
    for(const filter of [{kind:'APPROACH'},{q:'absent'},{bounds:'8,9,10,11'},{within:'unavailable'}]){
      expect(index.snapshot({...exact,...filter}).items).toEqual([]);
      expect(index.exportPage({...exact,...filter}).total).toBe(0);
    }
  });
  it('keeps standalone walking context in the enclosing export without requiring an arrival or inferring a destination',()=>{
    const region=record('r','REGION'),area=record('a','AREA','r'),sector=record('s','SECTOR','a');
    const permit={kind:'PERMISSION' as const,id:'permit',text:'Notice',mandatory:true,sourceId:'guide',evidenceIds:['witness']};
    area.information={schemaVersion:1,accessRules:[permit]};
    area.sources=[{sourceId:'guide',subjectId:'a',guide:'Book'}];
    const trail=record('trail','PATH_SEGMENT','a');
    trail.line={type:'LineString',coordinates:[[0,0],[0.2,0.3],[1,0]]};
    trail.spatial={...trail.spatial,precision:'APPROXIMATE',horizontalUncertaintyMetres:15,
      evidenceIds:['rockingest:walk:v1','basis:documented','sector:s','direction:BOTH','access:UNKNOWN']};
    trail.sources=[{sourceId:'guide',subjectId:'line'}];
    const records=[region,area,sector,trail,record('nested','PATH_SEGMENT','s'),record('b','AREA','r'),
      record('outside','PATH_SEGMENT','b'),{...trail,id:'retired',stage:'ARCHIVED' as const}];
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),
      new Map([['old','a']]),'edition');
    expect(index.page({within:'a'}).items.map(i=>i.id)).toEqual(['a','s']);
    expect(index.page({within:'a',q:'trail'}).items.map(i=>i.id)).toContain('trail');
    expect(index.snapshot({within:'s'}).items.map(i=>i.id)).toEqual(['a','nested','r','s']);
    const rows=index.snapshot({within:'old'}).items;
    expect(rows.map(i=>i.id)).toEqual(['a','nested','r','s','trail']);
    expect(index.snapshot({within:'a'}).items).toEqual(rows);
    expect(index.exportPage({within:'a'}).items).toEqual(rows);
    expect(index.exportPage({within:'a',offset:4,limit:1})).toMatchObject({total:5,next:null,items:[index.item('trail')]});
    for(const row of [rows.at(-1),index.snapshot({within:'trail'}).items.at(-1)]){
      expect(row).toEqual(index.item('trail'));
      expect(ClimbingExplorerItemSchema.parse(row)).toMatchObject({source:'CLIMBING_INGEST',geometry:trail.line,
        view:{record:{spatial:trail.spatial,sources:trail.sources,parkingId:null,sectorId:null,segmentIds:[]}},
        details:{accessNotices:[{placeId:'a',rule:permit},{placeId:'trail',text:'Access · UNKNOWN'}]}});
      expect(row?.details.arrivalEvidence).toBeUndefined();
      expect(row?.view?.walks).toBeUndefined();
    }
    for(const filter of [{kind:'AREA'},{source:'ROCKDEV'},{q:'missing'},{bounds:'8,9,10,11'},{related:'b'}]){
      expect(index.snapshot({within:'a',...filter}).items.some(i=>i.id==='trail')).toBe(false);
    }
  });
  it('includes offscreen ancestry and serving access in an offline selection',()=>{
    const {index}=fixture(),snapshot=index.snapshot({within:'boulder'});
    expect(snapshot.items.map(i=>i.id)).toEqual(['approach','boulder','parking','problem','region','sector','segment']);
    expect(snapshot.items.some(i=>i.id==='other')).toBe(false);
  });
  it('does not pull a connected leg into an unrelated pack just because its parent was exported',()=>{
    const {records,aliases}=fixture();
    records.push(record('storage','AREA','region'));
    records.find(r=>r.id==='segment')!.parentId='storage';
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'linked');
    expect(index.snapshot({within:'storage'}).items.map(i=>i.id)).toEqual(['region','storage']);
    const ids=index.snapshot({within:'sector'}).items.map(i=>i.id);
    expect(ids).toEqual(['approach','boulder','parking','problem','region','sector','segment','storage']);
  });
  it('exports more than 5000 problems in complete, stable, bounded pages',()=>{
    const {records,aliases}=fixture();
    records.push(...Array.from({length:6001},(_,i)=>record('large-problem-'+i,'PROBLEM','boulder')));
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'stable-export');
    expect(()=>index.snapshot({within:'old-sector'})).toThrow(/bound/u);
    const first=index.exportPage({within:'old-sector',limit:5000}),second=index.exportPage({within:'old-sector',offset:first.next!,limit:5000});
    const items=[...first.items,...second.items];
    expect(first.total).toBe(6008);expect(items).toHaveLength(first.total);expect(new Set(items.map(item=>item.id)).size).toBe(first.total);
    expect(items.filter(item=>item.kind==='PATH_SEGMENT').map(item=>item.id)).toEqual(['segment']);
    expect(items.filter(item=>item.kind==='PROBLEM')).toHaveLength(6002);
    expect(items.some(item=>item.id==='parking')).toBe(true);expect(items.some(item=>item.id==='other')).toBe(false);
    expect(second).toMatchObject({next:null,revision:'stable-export'});
  },20_000); // Builds and pages 5000+ records: about 1.3 s alone, past 5 s when the suite shares a loaded machine.
  it('handles a line crossing the viewport and rejects malformed bounds',()=>{
    const {index}=fixture();
    expect(index.page({bounds:'0.2,-0.1,0.3,0.1'}).items.map(i=>i.id)).toEqual(['approach']);
    expect(index.page({bounds:'0.2,0.2,0.3,0.3'}).items).toEqual([]);
    expect(()=>ClimbingExplorerQuerySchema.parse({bounds:'181,0,182,1'})).toThrow();
  });
  it('keeps old downloads readable while core references stay canonical',()=>{
    const {index}=fixture(),parking=index.item('parking')!,sector=index.item('sector')!;
    expect(explorerReference(parking,'sector')).toBe('sector');
    expect(explorerRelated(parking,sector)).toBe(true);
    expect(explorerRelated(parking,index.item('region')!)).toBe(false);
    expect(explorerReference({source:'ROCKDEV',sourceId:'legacy-project',provenance:{}},'sector')).toBe('rockdev:legacy-project:sector');
  });
});

describe('browse a matching branch',()=>{
  it('counts same-name routes once each without losing sibling pitches from search or export',()=>{
    const wall=record('wall','CLIFF','sector')
    const routes=['a','b'].map(id=>({...record(id,'ROUTE','wall'),name:'Repeat'}))
    const pitches=routes.map(({id})=>({...record('p-'+id,'PITCH','wall'),name:'L1',
      climb:{schemaVersion:1 as const,sectorId:'sector',areaId:null,regionId:'region',rockId:'wall',routeId:id,omissions:[],drawings:[]}}))
    const rows=[record('region','REGION'),record('sector','SECTOR','region'),wall,...routes,...pitches]
    const index=new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),new Map(),'9')
    const query={browse:true,outline:true,mode:'TREE'}
    for(const parent of [undefined,'region','sector']){
      const page=index.page({...query,parent})
      assert.equal(page.matches,2)
      assert.equal(page.items[0]?.details.matches,2)
    }
    const page=index.page({...query,parent:'wall',limit:1})
    assert.equal(page.total,4)
    assert.equal(page.matches,2)
    assert.equal(index.page({...query,kind:'PITCH'}).matches,2)
    assert.equal(index.page({...query,q:'L1'}).matches,2)
    const saved=index.snapshot({within:'wall'}).items.filter(item=>item.kind==='PITCH')
    assert.deepEqual(saved.map(item=>[item.id,(item.details.climb as {routeId:string}).routeId]).sort(),[['p-a','a'],['p-b','b']])
  })
  const base={browse:true,outline:true,mode:'TREE',discipline:'BOULDERING',minimumGrade:'6A',maximumGrade:'6C'}
  function climbs(){
    const {records,aliases}=fixture(),problem=records.find(r=>r.id==='problem')!
    problem.characteristics=[{key:'QUALITY',valueSchemaVersion:1,value:{stars:4,outOf:5}},
      {key:'LANDING',valueSchemaVersion:1,value:{stars:2}},{key:'SIT_START',valueSchemaVersion:1,value:{}}]
    const other=record('hard','PROBLEM','boulder')
    other.grade={system:'Font',value:'7B'}
    other.characteristics=[{key:'QUALITY',valueSchemaVersion:1,value:{stars:3,outOf:3}}]
    const rock=records.find(r=>r.id==='boulder')!
    rock.characteristics=[{key:'ROCK_TYPE',valueSchemaVersion:1,value:{rockTypeIds:['granite']}}]
    return new ClimbingExplorerIndex([...records,other].map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'9')
  }
  it('counts matches on every ancestor, paginates siblings and never combines sibling facts',()=>{
    const index=climbs()
    const q={...base,quality:'2',traits:'SIT_START',rock:'granite',landing:'2'}
    expect(index.page({...q,quality:'3'})).toMatchObject({items:[],matches:0})
    expect(index.page({...q,rock:'limestone'}).total).toBe(0)
    expect(index.page({...q,traits:'SIT_START,HIGHBALL'}).total).toBe(0)
    for(const [parent,id] of [[undefined,'region'],['region','sector'],['old-sector','boulder'],['boulder','problem']]){
      const page=index.page({...q,parent})
      expect(page).toMatchObject({total:1,matches:1,items:[{id,hasChildren:id!=='problem',details:{matches:1}}]})
      expect(page.items[0]).not.toHaveProperty('view')
    }
    const siblings={...base,parent:'boulder',maximumGrade:'8A',limit:1}
    expect(index.page(siblings)).toMatchObject({total:2,matches:2,items:[{id:'hard'}]})
    expect(index.page({...siblings,offset:1})).toMatchObject({total:2,matches:2,items:[{id:'problem'}]})
    expect(index.page({...q,outline:false,mode:'FLAT',group:'SECTOR'})).toMatchObject({matches:1,items:[{id:'sector'}]})
  })
  it('rejects invalid facet names and values at the query boundary',()=>{
    for(const q of [{quality:'0'},{quality:'4'},{landing:'3,2'},{holds:'JUG,JUG'},{rock:'unknown-rock'},{angle:'STEEP'}])
      expect(ClimbingExplorerQuerySchema.safeParse(q).success).toBe(false)
  })
})

it('retains the historical route by ID, alias and saved guide while counting only active siblings',()=>{
  const {records,aliases}=fixture(),old=record('old','ROUTE','sector'),other=record('other-route','ROUTE','sector');
  aliases.set('alias','old');
  const routeHistory={status:'DESTROYED' as const,reason:'Test reason',guide:'Test guide',sourceId:'guide',subjectId:'entry',
    original:'a'.repeat(64),assessment:'b'.repeat(64),request:'d414b136-f514-440b-9d8e-81caaf30bebe'};
  const index=new ClimbingExplorerIndex([...records,old,other].map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z',
    ...(record===old?{routeHistory}:{})})),aliases,'10');
  const item=ClimbingExplorerItemSchema.parse(index.item('alias'));
  expect(item.id).toBe('old');
  expect(item.details.routeHistory).toEqual({status:'DESTROYED',reason:'Test reason',guide:'Test guide'});
  expect(item.view?.access).toEqual([]);
  expect(index.item('sector')!.details.historicalRoutes).toEqual([{id:'old',name:'old'}]);
  expect(index.item('sector')!.view?.children.some(c=>c.id==='old')).toBe(false);
  expect(index.item('region')!.view?.counts.routes).toBe(1);
  expect(index.disciplineMix('region').UNKNOWN).toBe(1);
  expect(index.page({kind:'ROUTE',mode:'FLAT',sort:'QUALITY'}).items.map(x=>x.id)).toEqual(['other-route']);
  expect(index.snapshot({within:'sector'}).items.some(x=>x.id==='old')).toBe(true);
});

it('projects the nearest administrative decision to search and saved rows without relocating a child',()=>{
  const {records,aliases}=fixture();
  const decision={version:1 as const,revision:1,recordId:'region',status:'ASSIGNED' as const,
    members:[{country:'country:FR',region:null}],original:'1'.repeat(64),assessment:'2'.repeat(64),
    sourceId:'11111111-1111-4111-8111-111111111111',request:'22222222-2222-4222-8222-222222222222',citation:'Test'};
  const child={...decision,recordId:'other',status:'UNKNOWN' as const,members:[]};
  const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z',
    administrative:record.id==='region'?decision:record.id==='other'?child:undefined})),aliases,'10');
  expect(index.item('region')!.geometry).toBeNull();
  expect(index.item('other')!.details.administrative).toEqual(child);
  expect(index.item('problem')!.details.administrative).toEqual(decision);
  expect(index.page({kind:'SECTOR'}).items.find(row=>row.id==='sector')!.details.administrative).toEqual(decision);
  expect(index.snapshot({kind:'SECTOR'}).items.find(row=>row.id==='sector')!.details.administrative).toEqual(decision);
});

it('keeps conditional options together through search, hierarchies, filters and frozen snapshots',()=>{
  const {records,aliases}=fixture(),route=record('route','ROUTE','sector'),legacy=record('legacy','ROUTE','sector')
  const basis={id:'a',sourceId:'guide',evidenceIds:['proof'],text:'Published wording'}
  legacy.grade={system:'French',value:'6b'}
  legacy.information={schemaVersion:1,classifications:[{...basis,kind:'STYLE',text:'DWS'}]}
  route.information={schemaVersion:1,gradeReadings:[{...basis,kind:'TABLE'}],
    classifications:[{...basis,kind:'STYLE',text:'Traverse'}],disciplines:[{...basis,kind:'DWS'}],
    gradeApplications:[{...basis,baseline:legacy.grade,unconditional:null,options:[
      {condition:'Low water',grade:'BASELINE'},{condition:'High water',grade:{system:'French',value:'7a'}}]}]}
  const index=new ClimbingExplorerIndex([...records,route,legacy].map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'11')
  const ids=(q:object)=>index.page({kind:'ROUTE',...q}).items.map(row=>row.id)
  expect(ids({discipline:'DWS'})).toEqual(['route'])
  expect(ids({discipline:'ROPED'})).toEqual(['legacy'])
  expect(ids({protectionStyle:'UNKNOWN'})).toEqual(['legacy'])
  expect(ids({q:'High water 7a'})).toEqual(['route'])
  expect(ids({discipline:'DWS',minimumGrade:'6c',maximumGrade:'6c+'})).toEqual([])
  for(const grade of ['6b','7a'])expect(ids({discipline:'DWS',minimumGrade:grade,maximumGrade:grade})).toEqual(['route'])
  expect(index.disciplineMix('region')).toMatchObject({DWS:1,UNKNOWN:1})
  const frozen=index.snapshot({within:'sector'}).items.find(row=>row.id==='route')!
  const item=ClimbingExplorerItemSchema.parse(index.item('route'))
  expect(item.details.gradeValue).toBeNull()
  expect(item.details.protectionStyle).toBeUndefined()
  expect(item.view?.record.information).toEqual(route.information)
  expect(item.details.routeContext).toMatchObject({discipline:'DWS',noUnconditionalGrade:true,classifications:['Traverse'],
    options:[{condition:'Low water',value:'6b',basis:'BASELINE'},{condition:'High water',value:'7a',basis:'EXACT'}]})
  expect(index.item('sector')?.details.childFacts).toMatchObject({route:{routeContext:item.details.routeContext}})
  expect(index.page({q:'Traverse'}).items.find(row=>row.id==='route')?.details.routeContext).toEqual(item.details.routeContext)
  expect(frozen.details.routeContext).toEqual(item.details.routeContext)
  expect(frozen.details.information).toEqual(route.information)
  expect(index.item('legacy')?.details.gradeValue).toEqual('6b')
  const cliff=record('wall','CLIFF','sector')
  const wall=(routes:ClimbingRecord[])=>new ClimbingExplorerIndex([...records,cliff,
    ...routes.map(r=>({...r,parentId:cliff.id}))].map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'12')
  expect(wall([route]).item('wall')?.details.protectionStyle).toBeUndefined()
  expect(wall([route,legacy]).item('wall')?.details.protectionStyle).toBe('UNKNOWN')
})
