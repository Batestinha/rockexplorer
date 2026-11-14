import {describe,it,expect} from 'vitest';
import {assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {completePhysicalHierarchy} from '../services/climbing-api/src/physical-hierarchy.js';
import {newHumanRecord} from '../src/climbing/record-state.js';
import {strictContainerHierarchy} from '../services/climbing-api/src/repair-container-hierarchy.js';
const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord=>({
  id,kind,parentId,revision:1,name:id,description:'',visibility:'PUBLIC',stage:'SCOUTED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
});
const identity=(kind:string,parts:readonly string[])=>kind+':'+parts.join(':');
describe('mandatory physical hierarchy',()=>{
  it('forbids nested and skipped container levels, including empty and archived containers',()=>{
    const r=record('r','REGION'),a=record('a','AREA','r'),s=record('s','SECTOR','a');
    for(const stage of ['SCOUTED','ARCHIVED'] as const)for(const [kind,parent] of [
      ['REGION','r'],['AREA','a'],['AREA','s'],['SECTOR','r'],['SECTOR','s'],['SECTOR',null],['AREA',null],
    ] as const)expect(()=>assertClimbingGraph([r,a,s,{...record('invalid',kind,parent),stage}])).toThrow();
    expect(()=>assertClimbingGraph([r,a,s,record('b','BOULDER','s')])).not.toThrow();
  });
  it('repairs retained nested source sectors without changing identities, boulders or evidence',()=>{
    const rows=[record('r','REGION'),record('a','AREA','r'),record('outer','SECTOR','a'),
      record('inner','SECTOR','outer'),record('b','BOULDER','inner'),{...record('old','AREA'),stage:'ARCHIVED' as const}];
    const before=new Map(rows.map(r=>[r.id,newHumanRecord(r)]));
    const after=new Map([...before,...strictContainerHierarchy(before)]);
    expect(after.get('inner')!.record.parentId).toBe('a');expect(after.get('b')!.record).toEqual(before.get('b')!.record);
    expect(before.get('inner')!.record.parentId).toBe('outer');
    expect(after.get(after.get('old')!.record.parentId!)!.record).toMatchObject({kind:'REGION',stage:'ARCHIVED',establishment:[]});
    expect(strictContainerHierarchy(after).size).toBe(0);
    assertClimbingGraph([...after.values()].map(s=>s.record));
  });
  it.each(['BOULDER'] as const)('requires complete ancestry for every %s at every stage and precision',kind=>{
    for(const stage of ['POTENTIAL_UNVISITED','SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED','BUSTED','ARCHIVED'] as const){
      const b={...record('b',kind),stage},s=record('s','SECTOR'),a=record('a','AREA'),r=record('r','REGION');
      expect(()=>assertClimbingGraph([b])).toThrow(/rock sector requires an explicit omission/u);
      b.parentId='s';expect(()=>assertClimbingGraph([b,s])).toThrow(/ancestry|ancestor|explicit omission/u);
      s.parentId='a';expect(()=>assertClimbingGraph([b,s,a])).toThrow(/ancestry|ancestor|explicit omission/u);
      a.parentId='r';expect(()=>assertClimbingGraph([b,s,a,r])).not.toThrow();
      s.kind='SEARCH_AREA';expect(()=>assertClimbingGraph([b,s,a,r])).toThrow(/relationship/u);
    }
  });
  it('completes missing container levels without inventing measurements or training observations',()=>{
    const states=new Map([record('b','BOULDER','s'),record('s','SECTOR','r'),record('r','REGION')].map(r=>[r.id,newHumanRecord(r)]));
    const after=new Map([...states,...completePhysicalHierarchy(states,identity)]);
    assertClimbingGraph([...after.values()].map(s=>s.record));
    expect(after.get('b')!.record.parentId).toBe('s');
    const area=after.get(after.get('s')!.record.parentId!)!;
    expect(area.record).toMatchObject({kind:'AREA',parentId:'r',generated:true,establishment:[],spatial:{point:null,footprint:null,precision:'UNKNOWN'}});
    expect(completePhysicalHierarchy(after,identity).size).toBe(0);
  });
  it('rejects new unlocated orphans and preserves historical originals during explicit migration',()=>{
    const b=newHumanRecord({...record('b','BOULDER'),stage:'ARCHIVED'}),before=new Map([['b',b]]);
    expect(()=>completePhysicalHierarchy(before,identity)).toThrow(/select a sector/u);
    const after=new Map([...before,...completePhysicalHierarchy(before,identity,true)]);
    assertClimbingGraph([...after.values()].map(s=>s.record));
    expect(b.record.parentId).toBeNull();expect(after.size).toBe(4);
    for(const s of after.values()){expect(s.record.spatial.point).toBeNull();expect(s.record.establishment).toEqual([]);}
  });
});
