import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingRecord} from '../../../dist/climbing/model.js';
import {canonicalValue,newHumanRecord,resolveRecordState,contribute,type RecordState} from '../../../dist/climbing/record-state.js';
import {learningSupport} from '../../../dist/climbing/learning.js';
import {reconcileAutomaticGrouping,geographicChanges,type GroupingGeometry} from '../src/grouping.js';
const distances={sectorMetres:50,areaMetres:500,regionMetres:5000};
const identity=(kind:string,parts:readonly string[])=>kind.toLowerCase()+':'+parts.join(',');
function state(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null,x=0):RecordState{
  const record:ClimbingRecord={id,revision:1,kind,parentId,name:id,description:'',visibility:'PRIVATE',stage:'SCOUTED',generated:false,
    spatial:{point:{type:'Point',coordinates:[x,0]},footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:100,evidenceIds:[]},
    sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:kind==='APPROACH'?parentId:null,parkingId:null,segmentIds:[],
    line:kind==='PATH_SEGMENT'?{type:'LineString',coordinates:[[0,0],[0.001,0]]}:null};
  if(['REGION','AREA','SECTOR'].includes(kind)){record.generated=true;record.grouping={membership:'AUTOMATIC',nameComponents:[]};}
  return {record,createdByHuman:true,contributions:[],corrections:{...record}} as RecordState;
}
function validState(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null,x=0):RecordState{
  const result=state(id,kind,parentId,x),{id:_id,revision:_revision,...fields}=result.record;result.corrections=fields;
  return result;
}
const geometry:GroupingGeometry={
  async edges(records,metres){return records.flatMap((a,i)=>records.slice(i+1).flatMap(b=>{
    const distance=Math.abs(a.spatial.point!.coordinates[0]-b.spatial.point!.coordinates[0])*111_000;
    return distance<=metres?[{a:a.id,b:b.id,metres:distance}]:[];
  }));},
  async envelopes(groups){return new Map(groups.map(group=>{
    const x=group.members[0]!.spatial.point!.coordinates[0];
    return [group.id,{point:{type:'Point' as const,coordinates:[x,0] as [number,number]},
      footprint:{type:'Polygon' as const,coordinates:[[[x-0.00001,-0.00001],[x+0.00001,-0.00001],
        [x+0.00001,0.00001],[x-0.00001,0.00001],[x-0.00001,-0.00001]]] as [number,number][][]}}];
  }));},
};
const records=(states:Map<string,RecordState>)=>[...states.values()].map(s=>s.record);
describe('owner regrouping transaction plan',()=>{
  it('retains existing mixed-visibility hierarchy during unrelated publication and keeps private coordinates out of its stored geometry',async()=>{
    const root=validState('region','REGION'),area=validState('area','AREA','region'),sector=validState('sector','SECTOR','area');
    const shared=validState('shared','BOULDER','sector'),hidden=validState('hidden','BOULDER','sector',0.1);
    for(const s of [root,area,sector,shared]){s.record.visibility='MEMBERS';s.corrections.visibility='MEMBERS';}
    const before=new Map([root,area,sector,shared,hidden].map(s=>[s.record.id,s]));
    const renamed={...hidden,record:{...hidden.record,name:'New source label'}};
    const scope=geographicChanges(before,new Map([['hidden',renamed]]));expect(scope.size).toBe(0);
    const after=new Map([...before,...await reconcileAutomaticGrouping(before,distances,geometry,identity,new Map(),scope)]);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for(const [id,s] of before)expect(after.get(id)!.record.parentId).toBe(s.record.parentId);
    for(const id of ['region','area','sector'])expect(after.get(id)!.record.spatial.point).toEqual(shared.record.spatial.point);
    // Explicit policy reconciliation also preserves this valid mixed audience membership.
    const regrouped=await reconcileAutomaticGrouping(after,distances,geometry,identity);
    expect(regrouped.get('hidden')?.record.parentId??after.get('hidden')!.record.parentId).toBe('sector');
  });
  it('does not regroup a distant unrelated member when a different place receives a new position',async()=>{
    const sector=validState('sector','SECTOR'),a=validState('a','BOULDER','sector'),b=validState('b','BOULDER','sector',0.1);
    const before=new Map([sector,a,b].map(s=>[s.record.id,s]));
    const after=new Map([...before,...await reconcileAutomaticGrouping(before,distances,geometry,identity,new Map(),new Set())]);
    expect(after.get('a')!.record.parentId).toBe('sector');expect(after.get('b')!.record.parentId).toBe('sector');
    expect(records(after).filter(r=>r.kind==='SECTOR')).toHaveLength(1);
  });
  it('groups a newly positioned place without turning derived boundaries into observations or advanced stages',async()=>{
    const boulder=validState('boulder','BOULDER');boulder.record.grouping={membership:'AUTOMATIC',nameComponents:[]};
    const before=new Map([[boulder.record.id,boulder]]),changed=await reconcileAutomaticGrouping(before,distances,geometry,identity),after=new Map([...before,...changed]);
    assertClimbingGraph(records(after));expect(after.get('boulder')!.record.parentId).toBe('sector:boulder');
    expect(after.get('sector:boulder')!.record).toMatchObject({kind:'SECTOR',stage:'POTENTIAL_UNVISITED',generated:true,
      spatial:{precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},establishment:[]});
    for(const generated of [...after.values()].filter(s=>s.generatedByOwner)){
      expect(learningSupport(generated.record)).toMatchObject({object:{eligible:false},area:{eligible:false}});
      expect({...resolveRecordState(generated),revision:1}).toEqual(generated.record);
    }
  });
  it('retains each source sector and its geometry while assigning a new neighbour',async()=>{
    const left=validState('left','SECTOR'),right=validState('right','SECTOR',null,0.0003);
    for(const source of [left,right]){source.record.generated=false;source.record.sources=[{sourceId:'book',subjectId:source.record.id}];}
    const a=validState('a','BOULDER','left'),b=validState('b','BOULDER','right',0.0003),c=validState('c','BOULDER',null,0.00029);
    const before=new Map([left,right,a,b,c].map(s=>[s.record.id,s]));
    const changed=await reconcileAutomaticGrouping(before,distances,geometry,identity),after=new Map([...before,...changed]);
    expect(after.get('a')!.record.parentId).toBe('left');expect(after.get('b')!.record.parentId).toBe('right');
    expect(after.get('c')!.record.parentId).toBe('right');
    expect(after.get('left')!.record.spatial).toEqual(left.record.spatial);expect(after.get('right')!.record.spatial).toEqual(right.record.spatial);
    expect(after.get('left')!.record.stage).toBe('SCOUTED');assertClimbingGraph(records(after));
  });
  it('retains parking and creates one approach per sector after a split, sharing its exact path segments',async()=>{
    const sector=validState('old','SECTOR'),a=validState('a','BOULDER','old'),b=validState('b','BOULDER','old',0.01);
    const parking=validState('parking','PARKING'),path=validState('segment','PATH_SEGMENT'),approach=validState('approach','APPROACH');
    parking.record.sectorIds=['old'];parking.corrections.sectorIds=['old'];approach.record.sectorId='old';approach.corrections.sectorId='old';
    approach.record.segmentIds=['segment'];approach.corrections.segmentIds=['segment'];approach.record.parkingId='parking';approach.corrections.parkingId='parking';
    const before=new Map([sector,a,b,parking,path,approach].map(s=>[s.record.id,s]));
    const changed=await reconcileAutomaticGrouping(before,distances,geometry,identity),after=new Map([...before,...changed]);
    assertClimbingGraph(records(after));
    expect(after.get('parking')!.record.sectorIds).toEqual(['old','sector:b']);
    const approaches=records(after).filter(r=>r.kind==='APPROACH');expect(approaches).toHaveLength(2);
    expect(approaches.map(r=>r.sectorId).sort()).toEqual(['old','sector:b']);
    expect(approaches.every(r=>canonicalValue(r.segmentIds)==='["segment"]'&&r.parkingId==='parking')).toBe(true);
    expect(after.get('segment')).toBe(path);
    expect((await reconcileAutomaticGrouping(after,distances,geometry,identity)).size).toBe(0);
    const original=after.get('approach')!;
    after.set('approach',{...original,record:{...original.record,description:'Updated access advice'},
      corrections:{...original.corrections,description:'Updated access advice'}});
    const refreshed=new Map([...after,...await reconcileAutomaticGrouping(after,distances,geometry,identity)]);
    expect(records(refreshed).filter(r=>r.kind==='APPROACH').every(r=>r.description==='Updated access advice')).toBe(true);
    const moved=refreshed.get('b')!;moved.record={...moved.record,spatial:{...moved.record.spatial,point:{type:'Point',coordinates:[0.0001,0]}}};
    const redirects=new Map<string,string>();
    const combined=new Map([...refreshed,...await reconcileAutomaticGrouping(refreshed,distances,geometry,
      (kind,parts)=>'merged:'+identity(kind,parts),redirects)]);
    expect(records(combined).filter(r=>r.kind==='APPROACH'&&r.stage!=='ARCHIVED')).toHaveLength(1);
    expect([...redirects.values()]).toContain('approach');assertClimbingGraph(records(combined));
  });
  it('preserves unlocated work when its located neighbour moves out of a generated container',async()=>{
    const sector=validState('old','SECTOR'),a=validState('a','BOULDER','old'),unlocated=validState('unlocated','BOULDER','old');
    unlocated.record.spatial.point=null;unlocated.record.spatial.precision='UNKNOWN';
    const before=new Map([sector,a,unlocated].map(s=>[s.record.id,s]));
    const after=new Map([...before,...await reconcileAutomaticGrouping(before,distances,geometry,identity)]);
    expect(after.get('old')!.record.stage).toBe('SCOUTED');expect(after.get('unlocated')).toBe(unlocated);
    ClimbingRecordSchema.parse(after.get('unlocated')!.record);
  });
  it('lets a later stated source boundary supersede computed grouping and retains the generated baseline on withdrawal',async()=>{
    const boulder=validState('boulder','BOULDER'),input=new Map([['boulder',boulder]]);
    const grouped=await reconcileAutomaticGrouping(input,distances,geometry,identity),sector=grouped.get('sector:boulder')!;
    const {id:_id,revision:_revision,...fields}=sector.record;
    const claim={key:'book:sector',revision:1,withdrawn:false,claimIds:['claim'],fields:{...fields,name:'Source sector',parentId:'source-area',
      generated:false,stage:'DEVELOPMENT_ADVANCED' as const,sources:[{sourceId:'book',subjectId:'sector'}],
      spatial:{point:{type:'Point' as const,coordinates:[0.05,0] as [number,number]},footprint:null,precision:'APPROXIMATE' as const,
        horizontalUncertaintyMetres:500,evidenceIds:[]}}};
    const stated=contribute(sector,claim);
    expect(stated.record).toMatchObject({name:'Source sector',parentId:'source-area',generated:false,stage:'DEVELOPMENT_ADVANCED',spatial:claim.fields.spatial});
    const withdrawn=contribute(stated,{...claim,revision:2,withdrawn:true});
    expect(withdrawn.record).toMatchObject({name:sector.record.name,generated:true,stage:'POTENTIAL_UNVISITED',spatial:sector.record.spatial});
  });
});
