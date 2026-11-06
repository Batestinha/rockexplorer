import {describe,it,expect} from 'vitest';
import {assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {completePhysicalHierarchy} from '../services/climbing-api/src/physical-hierarchy.js';
import {newHumanRecord} from '../src/climbing/record-state.js';
const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord=>({
  id,kind,parentId,revision:1,name:id,description:'',visibility:'PRIVATE',stage:'SCOUTED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
});
const identity=(kind:string,parts:readonly string[])=>kind+':'+parts.join(':');
describe('mandatory physical hierarchy',()=>{
  it.each(['BOULDER','LOW_CLIFF'] as const)('requires complete ancestry for every %s at every stage and precision',kind=>{
    for(const stage of ['POTENTIAL_UNVISITED','SCOUTED','DEVELOPMENT_STARTED','DEVELOPMENT_ADVANCED','BUSTED','ARCHIVED'] as const){
      const b={...record('b',kind),stage},s=record('s','SECTOR'),a=record('a','AREA'),r=record('r','REGION');
      expect(()=>assertClimbingGraph([b])).toThrow(/needs a sector/u);
      b.parentId='s';expect(()=>assertClimbingGraph([b,s])).toThrow(/area and region/u);
      s.parentId='a';expect(()=>assertClimbingGraph([b,s,a])).toThrow(/area and region/u);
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
