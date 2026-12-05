import {describe,it,expect} from 'vitest';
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
  it('includes offscreen ancestry and serving access in an offline selection',()=>{
    const {index}=fixture(),snapshot=index.snapshot({within:'boulder'});
    expect(snapshot.items.map(i=>i.id)).toEqual(['approach','boulder','parking','problem','region','sector']);
    expect(snapshot.items.some(i=>i.id==='other')).toBe(false);
  });
  it('exports more than 5000 problems in complete, stable, bounded pages',()=>{
    const {records,aliases}=fixture();
    records.push(...Array.from({length:6001},(_,i)=>record('large-problem-'+i,'PROBLEM','boulder')));
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-05T00:00:00.000Z'})),aliases,'stable-export');
    expect(()=>index.snapshot({within:'old-sector'})).toThrow(/bound/u);
    const first=index.exportPage({within:'old-sector',limit:5000}),second=index.exportPage({within:'old-sector',offset:first.next!,limit:5000});
    const items=[...first.items,...second.items];
    expect(first.total).toBe(6007);expect(items).toHaveLength(first.total);expect(new Set(items.map(item=>item.id)).size).toBe(first.total);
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
