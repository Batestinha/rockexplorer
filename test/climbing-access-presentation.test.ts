import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {approachGeometry} from '../src/climbing/access-presentation.js';
import {projectAccess} from '../src/climbing/access-projection.js';
import {computeApproachTerminal} from '../src/climbing/approach-terminal.js';

const record=(id:string,kind:ClimbingRecord['kind'],extra:Partial<ClimbingRecord>={})=>ClimbingRecordSchema.parse({
  id,kind,revision:1,name:id,description:'',parentId:null,visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},sources:[],
  characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra,
});
describe('canonical approach presentation',()=>{
  it('clips a shared authored path to each complete approach’s own sector',()=>{
    const footprint=(left:number)=>({type:'Polygon' as const,coordinates:[[[left,0],[left+1,0],[left+1,1],[left,1],[left,0]] as [number,number][]]});
    const first=record('first','SECTOR'),second=record('second','SECTOR');
    first.spatial.footprint=footprint(2);second.spatial.footprint=footprint(4);
    const segment=record('shared','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0.5],[6,0.5]]}});
    const graph=new Map([first,second,segment].map(r=>[r.id,r]));
    for(const [sector,end] of [['first',2],['second',4]] as const){
      const computed=computeApproachTerminal([segment.line!.coordinates],graph.get(sector)!.spatial.footprint!,{trails:[]});
      const approach=record('approach-'+sector,'APPROACH',{sectorId:sector,segmentIds:['shared'],
        approachTerminal:{...computed.terminal,extensionId:null,outlineSha256:'a'.repeat(64)}});
      expect(computed.terminal.outcome).toBe('CROSSED');
      expect(approachGeometry(approach,graph)?.coordinates.at(-1)).toEqual([end,0.5]);
    }
    expect(segment.line!.coordinates.at(-1)).toEqual([6,0.5]);
  });
  it('draws the stored line only: no straight connector to a border the owner has not reached',()=>{
    const owner=record('owner','SECTOR');owner.spatial.footprint={type:'Polygon',coordinates:[[[2,0],[3,0],[3,1],[2,1],[2,0]]]};
    const segment=record('short','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0.5],[1,0.5]]}});
    const approach=record('approach','APPROACH',{sectorId:'owner',segmentIds:['short'],
      approachTerminal:{outcome:'UNREACHED',cut:null,extensionId:null,route:null,gapMetres:111_000,outlineSha256:'b'.repeat(64)}});
    expect(approachGeometry(approach,new Map([owner,segment].map(r=>[r.id,r])))?.coordinates).toEqual([[0,0.5],[1,0.5]]);
  });
  it('does not resolve a complete approach through hidden or missing shared references',()=>{
    const owner=record('owner','SECTOR'),approach=record('approach','APPROACH',{sectorId:'owner',segmentIds:['hidden']});
    expect(approachGeometry(approach,new Map([[owner.id,owner]]))).toBeNull();
  });
  it('validates and draws an extension attached to the retained authored tail, refusing an off-line cut',()=>{
    const parents=[record('region','REGION'),record('area','AREA',{parentId:'region'})];
    const owner=record('owner','SECTOR',{parentId:'area'}),segment=record('segment','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0],[1,0],[1.1,.1]]}});
    const extension=record('extension','PATH_SEGMENT',{generated:true,line:{type:'LineString',coordinates:[[1,0],[2,0]]}});
    const approach=record('approach','APPROACH',{sectorId:'owner',segmentIds:['segment','extension'],approachTerminal:{outcome:'EXTENDED',
      cut:{segment:0,at:[1,0]},start:{segment:0,at:[.1,0]},extensionId:'extension',route:'FREE',gapMetres:10,outlineSha256:'c'.repeat(64)}});
    const graph=[...parents,owner,segment,extension,approach];expect(()=>assertClimbingGraph(graph)).not.toThrow();
    expect(approachGeometry(approach,new Map(graph.map(r=>[r.id,r])))?.coordinates).toEqual([[0,0],[.1,0],[1,0],[2,0]]);
    const invalid=structuredClone(approach);invalid.approachTerminal!.cut!.at=[1,.5];
    const misplaced=structuredClone(extension);misplaced.line!.coordinates[0]=[1,.5];
    const bad=[...parents,owner,segment,misplaced,invalid];expect(()=>assertClimbingGraph(bad)).toThrow(/continuous/u);
    expect(approachGeometry(invalid,new Map(bad.map(r=>[r.id,r])))).toBeNull();
    // A stale cut whose extension still attaches to the authored end is a valid graph, but it is not drawn (2.5.1): the
    // whole walk would run past the border. The owner's border audit reports it (CUT_MISSED) and the next pass recuts it.
    const stillAttached=structuredClone(extension);stillAttached.line!.coordinates[0]=[1.1,.1];
    const stale=[...parents,owner,segment,stillAttached,invalid];expect(()=>assertClimbingGraph(stale)).not.toThrow();
    expect(approachGeometry(invalid,new Map(stale.map(r=>[r.id,r])))).toBeNull();
    expect(segment.line!.coordinates.at(-1)).toEqual([1.1,.1]);
  });
  it('preserves an adopted interior attachment across skipped authored tail segments',()=>{
    const parents=[record('region','REGION'),record('area','AREA',{parentId:'region'})],owner=record('owner','SECTOR',{parentId:'area'});
    const paths=[record('main','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0],[1,0],[1.1,.1]]}}),
      record('tail','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[1.1,.1],[1.2,.1]]}}),
      record('edited','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[1,0],[2,0]]}}),
      record('new-extension','PATH_SEGMENT',{generated:true,line:{type:'LineString',coordinates:[[2,0],[3,0]]}})];
    const approach=record('approach','APPROACH',{sectorId:'owner',segmentIds:paths.map(p=>p.id),approachTerminal:{outcome:'EXTENDED',
      cut:null,extensionId:'new-extension',adoptedIds:['edited'],adoptedJoins:[{segment:0,nextSegment:2,at:[1,0]}],route:'FREE',gapMetres:10,outlineSha256:'c'.repeat(64)}});
    const graph=[...parents,owner,...paths,approach];expect(()=>assertClimbingGraph(graph)).not.toThrow();
    expect(approachGeometry(approach,new Map(graph.map(r=>[r.id,r])))?.coordinates).toEqual([[0,0],[1,0],[2,0],[3,0]]);
    const invalid=structuredClone(approach);invalid.approachTerminal!.adoptedJoins![0]!.at=[1,.5];
    const bad=[...parents,owner,...paths,invalid];expect(()=>assertClimbingGraph(bad)).toThrow(/continuous/u);
    expect(approachGeometry(invalid,new Map(bad.map(r=>[r.id,r])))).toBeNull();
  });

  it('projects cut-attached and adopted extensions through the strict access reader',()=>{
    const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
    const sector=record(id(1),'SECTOR'),main=record(id(2),'PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0],[.001,0],[.0011,.0001]]}}),
      extension=record(id(3),'PATH_SEGMENT',{generated:true,line:{type:'LineString',coordinates:[[.001,0],[.002,0]]}});
    const approach=record(id(4),'APPROACH',{sectorId:sector.id,segmentIds:[main.id,extension.id],approachTerminal:{outcome:'EXTENDED',
      cut:{segment:0,at:[.001,0]},extensionId:extension.id,route:'FREE',gapMetres:10,outlineSha256:'a'.repeat(64)}});
    const graph=[sector,main,extension,approach];
    expect(projectAccess(graph).approaches[0]!.paths[0]!.coordinates).toEqual([[0,0],[.001,0],[.002,0]]);
    const next=record(id(5),'PATH_SEGMENT',{generated:true,line:{type:'LineString',coordinates:[[.002,0],[.0022,0]]}});
    approach.segmentIds.push(next.id);approach.approachTerminal={...approach.approachTerminal!,cut:null,extensionId:next.id,
      adoptedIds:[extension.id],adoptedJoins:[{segment:0,nextSegment:1,at:[.001,0]}]};
    const projected=projectAccess([...graph,next]).approaches[0]!.paths[0]!;
    expect(projected.coordinates).toEqual([[0,0],[.001,0],[.002,0],[.0022,0]]);
    expect(projected.terminal!.adoptedJoins).toEqual([{segment:0,nextSegment:1,at:[.001,0]}]);
    expect(main.line!.coordinates.at(-1)).toEqual([.0011,.0001]);
  });

});
