import {describe,expect,it} from 'vitest';
import {ApproachNetworkEdgeSchema,ApproachNetworkShardSchema,approachLength,approachMetres,joinApproachCoordinates,pedestrianDirection,
  type ApproachCoordinate,type ApproachNetworkEdge} from '../src/climbing/approach-network.js';
import {ApproachSnapError,SNAP_TO_PATH_METRES,classifyApproachAnchors,followApproachAnchors,prepareApproachNetwork,projectApproachAnchors,
  routeApproachAnchors,routeApproachLine,snapApproach} from '../src/climbing/approach-pathfinding.js';

const point=(x:number,y=0):ApproachCoordinate=>[-9+x/1000,38+y/1000];
const edge=(id:string,from:string,to:string,a:ApproachCoordinate,b:ApproachCoordinate,tags:Record<string,string>={highway:'path'})=>
  ApproachNetworkEdgeSchema.parse({edgeId:id,wayId:'1',fromNode:from,toNode:to,nodeIds:[from,to],coordinates:[a,b],
    tags,direction:pedestrianDirection(tags)});
const shard=(edges:ApproachNetworkEdge[],shardId='one')=>ApproachNetworkShardSchema.parse({schemaVersion:1,
  contract:'topomare.rockdev.approach-network-shard.v1',releaseId:'fixture-1',shardId,bounds:[-10,37,-8,39],edges});
const failure=(run:()=>unknown,code:string)=>{try{run();throw Error('Expected snapping failure');}catch(e){expect(e).toBeInstanceOf(ApproachSnapError);expect((e as ApproachSnapError).code).toBe(code);}};
const network={releaseId:'fixture-1',manifestSha256:'a'.repeat(64)};

// 2.11.0 (Baía Assentiz): the real tags of OSM way 634101868 "Estrada do Cabo da Roca" and footway 634101866.
describe('which ways are walked',()=>{
  it('lets an explicit foot permission override a prohibitive access, as Valhalla does',()=>{
    expect(pedestrianDirection({highway:'service',access:'private',foot:'yes',name:'Estrada do Cabo da Roca',surface:'asphalt'})).toBe('BOTH');
    expect(pedestrianDirection({highway:'pedestrian',foot:'designated',surface:'dirt'})).toBe('BOTH');
    for(const foot of ['designated','permissive','destination','official'])expect(pedestrianDirection({highway:'track',access:'no',foot})).toBe('BOTH');
  });
  it('still drops a way people may not walk',()=>{
    expect(pedestrianDirection({highway:'service',access:'private'})).toBeUndefined();
    expect(pedestrianDirection({highway:'service',access:'private',foot:'private'})).toBeUndefined();
    expect(pedestrianDirection({highway:'path',foot:'no'})).toBeUndefined();
    expect(pedestrianDirection({highway:'service',access:'no',foot:'customers'})).toBeUndefined();
    expect(pedestrianDirection({highway:'motorway',foot:'yes'})).toBeUndefined();
  });
  it('walks the roads Valhalla walks, never a motorroad or a busway',()=>{
    for(const highway of ['trunk','trunk_link','road'])expect(pedestrianDirection({highway})).toBe('BOTH');
    expect(pedestrianDirection({highway:'trunk',motorroad:'yes'})).toBeUndefined();
    expect(pedestrianDirection({highway:'trunk',motorroad:'yes',foot:'yes'})).toBeUndefined();
    expect(pedestrianDirection({highway:'trunk',foot:'no'})).toBeUndefined();
    expect(pedestrianDirection({highway:'busway'})).toBeUndefined();
  });
});
describe('pinned pedestrian approach network',()=>{
  it('preserves all original nodes and geometry, including an interior junction',()=>{
    const road={highway:'residential',surface:'asphalt'};
    const trunk=[edge('osm-way-10-0-1','1','2',point(0),point(1),road),edge('osm-way-10-1-2','2','3',point(1),point(2),road)];
    const branch=edge('branch','2','4',point(1),point(1,1));
    const result=snapApproach([shard([...trunk,branch])],[point(0),point(1,1)],25);
    expect(result.coordinates).toEqual([point(0),point(1),point(1,1)]);
    expect(result.steps.map(s=>s.edgeId)).toEqual(['osm-way-10-0-1','branch']);
    expect(result.distanceMetres).toBeCloseTo(approachLength(result.coordinates),8);
  });
  it('never connects geometric crossings or a bridge with different original node IDs',()=>{
    const a=edge('ground','1','2',point(-1),point(1));
    const b=edge('bridge','3','4',point(0,-1),point(0,1),{highway:'footway',bridge:'yes'});
    failure(()=>snapApproach([shard([a,b])],[point(-1),point(0,1)],25),'DISCONNECTED');
  });
  it('respects pedestrian direction, partial-edge starts and nearest-edge radius in metres',()=>{
    const a=edge('directed','1','2',point(0),point(1),{highway:'path','oneway:foot':'yes'});
    const result=snapApproach([shard([a])],[point(.25,.01),point(.75,.01)],2);
    expect(result.coordinates[0]).toEqual(point(.25,.01));
    expect(result.coordinates.at(-1)).toEqual(point(.75,.01));
    expect(result.connectors).toHaveLength(2);
    expect(result.steps[0]!.fromFraction).toBeCloseTo(.25,5);
    expect(result.steps[0]!.toFraction).toBeCloseTo(.75,5);
    failure(()=>snapApproach([shard([a])],[point(.75),point(.25)],25),'DISCONNECTED');
    failure(()=>snapApproach([shard([a])],[point(.25,.1),point(.75)],2),'NO_EDGE_WITHIN_RADIUS');
  });
  it('uses additional anchors to select a branch without off-network intermediate detours',()=>{
    const edges=[edge('a','1','2',point(0),point(1)),edge('b','2','3',point(1),point(2)),
      edge('c','1','4',point(0),point(1,1)),edge('d','4','3',point(1,1),point(2))];
    const result=snapApproach([shard(edges)],[point(0),point(1,1.01),point(2)],25);
    expect(result.steps.map(s=>s.edgeId)).toEqual(['c','d']);
    expect(result.coordinates).toEqual([point(0),point(1,1),point(2)]);
    expect(result.connectors).toHaveLength(0);
  });
  it('joins shards through matching original nodes and rejects conflicting seam evidence',()=>{
    const a=edge('a','1','2',point(0),point(1)),b=edge('b','2','3',point(1),point(2));
    expect(snapApproach([shard([a]),shard([a,b],'two')],[point(0),point(2)],25).coordinates).toEqual([point(0),point(1),point(2)]);
    expect(()=>snapApproach([shard([a]),shard([{...a,tags:{highway:'footway'}}],'two')],[point(0),point(1)],25)).toThrow('Conflicting network edge');
    expect(()=>snapApproach([shard([a]),{...shard([b],'two'),releaseId:'other'}],[point(0),point(2)],25)).toThrow('one pinned release');
  });
  it('returns actionable missing coverage and bounded-search failures',()=>{
    const a=edge('a','1','2',point(0),point(1));
    failure(()=>snapApproach([shard([a])],[[-11,38],point(0)],25),'MISSING_COVERAGE');
    failure(()=>snapApproach([shard([a])],[point(0),point(1)],25,{maximumVisitedNodes:1}),'SEARCH_LIMIT');
    failure(()=>snapApproach([shard([a])],[point(0),point(1)],25,{maximumCoordinates:1}),'SEARCH_LIMIT');
  });
  it('gives exactly the same result with a prepared network as preparing it for each snap',()=>{
    const shards=[shard([edge('b','2','3',point(1),point(2,1)),edge('a','1','2',point(0),point(1)),edge('c','3','4',point(2,1),point(3,1))])];
    const prepared=prepareApproachNetwork(shards);
    for(const anchors of [[point(0),point(3,1)],[point(0.5),point(1),point(2.5,1)],[point(3,1),point(0)]]){
      expect(snapApproach(shards,anchors,25,{prepared})).toEqual(snapApproach(shards,anchors,25));
    }
    expect(prepared.edges.map(e=>e.edgeId)).toEqual(['a','b','c']);
  });
});

// Test geometry near 38°N: metres east/north of the fixture origin.
const LON_METRE=1/(111_195*Math.cos(38*Math.PI/180)),LAT_METRE=1/111_195;
const at=(east:number,north:number):ApproachCoordinate=>[-9+east*LON_METRE,38+north*LAT_METRE];
const trail=shard([edge('trail','1','2',at(100,0),at(300,0),{highway:'residential',surface:'asphalt'})]);

describe('shared drawing rules',()=>{
  it('snaps a point only within the snap distance, never beyond the radius, unless the author chose',()=>{
    const projections=projectApproachAnchors([at(150,3),at(150,9),at(150,60),at(150,300)],trail.edges);
    expect(projections.map(p=>p&&Math.round(p.distance))).toEqual([3,9,60,undefined]);
    expect(classifyApproachAnchors(projections,10)).toEqual(['SNAP','NEW','NEW','NEW']);
    expect(classifyApproachAnchors(projections,25)).toEqual(['SNAP','NEW','NEW','NEW']);
    expect(classifyApproachAnchors(projections,5)).toEqual(['SNAP','NEW','NEW','NEW']);
    expect(classifyApproachAnchors(projectApproachAnchors([at(150,4.5)],trail.edges),4)).toEqual(['NEW']);
    expect(classifyApproachAnchors(projections,10,['NEW','SNAP','AUTO','AUTO'])).toEqual(['NEW','SNAP','NEW','NEW']);
    expect(SNAP_TO_PATH_METRES).toBe(8);
  });
  const follow=(anchors:ApproachCoordinate[])=>[followApproachAnchors([trail],network,anchors,10)];
  it('turns points away from mapped paths into new trail and follows the path between points on it',()=>{
    const on1=at(120,1),off=at(200,40),on2=at(280,1);
    const kinds=classifyApproachAnchors(projectApproachAnchors([on1,off,on2],trail.edges),10);
    expect(kinds).toEqual(['SNAP','NEW','SNAP']);
    expect(routeApproachAnchors({anchors:[on1,off,on2],kinds,follow})).toEqual([{mode:'FREE',coordinates:[on1,off,on2]}]);
    const tail=routeApproachAnchors({anchors:[on1,on2,off],kinds:['SNAP','SNAP','NEW'],follow});
    expect(tail.map(s=>s.mode)).toEqual(['FOLLOW','FREE']);
    expect(tail[1]).toEqual({mode:'FREE',coordinates:[on2,off]});
    const joined=joinApproachCoordinates(tail.map(s=>s.coordinates));
    expect(joined[0]).toEqual(on1);expect(joined.at(-1)).toEqual(off);
    if(tail[0]!.mode!=='FOLLOW')throw Error('Expected a Follow section');
    expect(tail[0]!.network).toEqual(network);expect(tail[0]!.radiusMetres).toBe(10);expect(tail[0]!.anchors).toEqual([on1,on2]);
    expect(tail[0]!.connectors).toHaveLength(2);expect(tail[0]!.steps.map(s=>s.edgeId)).toEqual(['trail']);
  });
  it('reports a failing point by its position in the whole drawing, or keeps that leg as drawn for an unattended author',()=>{
    const ground=edge('ground','1','2',at(0,0),at(200,0)),bridge=edge('bridge','3','4',at(200,-100),at(200,100),{highway:'footway',bridge:'yes'});
    const shards=[shard([ground,bridge])],anchors=[at(-50,60),at(20,1),at(150,1),at(201,80)];
    const route=(anchors:ApproachCoordinate[])=>[followApproachAnchors(shards,network,anchors,10)];
    const kinds=classifyApproachAnchors(projectApproachAnchors(anchors,shards[0]!.edges),10);
    expect(kinds).toEqual(['NEW','SNAP','SNAP','SNAP']);
    try{routeApproachAnchors({anchors,kinds,follow:route});throw Error('Expected a disconnected network');}
    catch(error){expect(error).toBeInstanceOf(ApproachSnapError);expect((error as ApproachSnapError).code).toBe('DISCONNECTED');expect((error as ApproachSnapError).anchorIndex).toBe(3);}
    const kept=routeApproachAnchors({anchors,kinds,follow:route,onFailure:'FREE'});
    expect(kept.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(kept[0]).toEqual({mode:'FREE',coordinates:[anchors[0],anchors[1]]});
    expect(kept[2]).toEqual({mode:'FREE',coordinates:[anchors[2],anchors[3]]});
    expect(joinApproachCoordinates(kept.map(s=>s.coordinates)).at(-1)).toEqual(anchors[3]);
    // Points outside every shard stay as drawn on both sides, and the rest still follows the path.
    const outside=routeApproachAnchors({anchors:[at(20,1),[-11,38],at(150,1),at(190,1)],kinds:['SNAP','SNAP','SNAP','SNAP'],follow:route,onFailure:'FREE'});
    expect(outside.map(s=>s.mode)).toEqual(['FREE','FOLLOW']);
    expect(outside[0]!.coordinates).toEqual([at(20,1),[-11,38],at(150,1)]);
  });
  it('splits a long run into Follow sections of at most 128 points that share a point where the drawing is closest to the path',()=>{
    const long=shard([edge('long','1','2',at(0,0),at(4000,0),{highway:'track'})]);
    const anchors=Array.from({length:200},(_,i)=>at(i*20,i===100?0:3)),projections=projectApproachAnchors(anchors,long.edges);
    const sections=routeApproachAnchors({anchors,kinds:classifyApproachAnchors(projections,10),distances:projections.map(p=>p?.distance),
      follow:run=>[followApproachAnchors([long],network,run,10)]});
    expect(sections.map(s=>s.mode)).toEqual(['FOLLOW','FOLLOW']);
    if(sections[0]!.mode!=='FOLLOW'||sections[1]!.mode!=='FOLLOW')throw Error('Expected Follow sections');
    expect(sections[0]!.anchors).toHaveLength(101);expect(sections[1]!.anchors).toHaveLength(100);
    expect(sections[0]!.anchors.at(-1)).toEqual(anchors[100]);expect(sections[1]!.anchors[0]).toEqual(anchors[100]);
    const joined=joinApproachCoordinates(sections.map(s=>s.coordinates));
    expect(joined[0]).toEqual(anchors[0]);expect(joined.at(-1)).toEqual(anchors.at(-1));
    expect(approachMetres(joined[1]!,at(0,0))).toBeLessThan(0.01);
  });
  it('routes an imported line: vertices beside the path follow it, the rest stays as drawn, ends stay exact',()=>{
    const line=[at(0,40),at(95,3),at(200,3),at(305,3),at(400,40)];
    const sections=routeApproachLine([trail],network,line,10);
    expect(sections.map(s=>s.mode)).toEqual(['FREE','FOLLOW','FREE']);
    expect(sections[0]).toEqual({mode:'FREE',coordinates:[line[0],line[1]]});
    expect(sections[2]).toEqual({mode:'FREE',coordinates:[line[3],line[4]]});
    const followed=sections[1]!;if(followed.mode!=='FOLLOW')throw Error('Expected a Follow section');
    expect(followed.anchors).toEqual([line[1],line[2],line[3]]);
    expect(followed.coordinates.some(c=>approachMetres(c,at(100,0))<0.01)).toBe(true);
    expect(followed.coordinates.some(c=>approachMetres(c,at(300,0))<0.01)).toBe(true);
    const joined=joinApproachCoordinates(sections.map(s=>s.coordinates));
    expect(joined[0]).toEqual(line[0]);expect(joined.at(-1)).toEqual(line.at(-1));
    // Nothing near a mapped path: the line stays one Free section. Same result with a prepared network.
    const far=[at(0,500),at(200,500)];
    expect(routeApproachLine([trail],network,far,10)).toEqual([{mode:'FREE',coordinates:far}]);
    expect(routeApproachLine([trail],network,line,10,{prepared:prepareApproachNetwork([trail])})).toEqual(sections);
  });
});
