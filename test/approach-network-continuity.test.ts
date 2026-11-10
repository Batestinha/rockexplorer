import {readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {ApproachNetworkShardSchema,approachLength,approachMetres,joinApproachCoordinates,type ApproachCoordinate} from '../src/climbing/approach-network.js';
import {followApproachAnchors,nearestApproachEdge,routeApproachLine,snapApproachToOutline} from '../src/climbing/approach-pathfinding.js';
import {computeApproachTerminal,terminalLine} from '../src/climbing/approach-terminal.js';
import type {SectorPolygon} from '../src/map/approach-clip.js';
const shard=ApproachNetworkShardSchema.parse(JSON.parse(readFileSync(new URL('./fixtures/barco-network-shard.json',import.meta.url),'utf8')));
const fixture=JSON.parse(readFileSync(new URL('./fixtures/barco-network-route.json',import.meta.url),'utf8')) as {
 source:{line:{coordinates:ApproachCoordinate[]};parking:{point:ApproachCoordinate}};binding:{releaseId:string;manifestSha256:string};outline:SectorPolygon;
 expected:{lengthMetres:number;checkpoints:{coordinate:ApproachCoordinate;name:string}[]}};

describe('a complete imported approach preserves its connected mapped walk',()=>{
 it('follows the actual Penha parking detour, trail notch and first way/outline crossing',()=>{
  const source=structuredClone(fixture.source.line.coordinates),sections=routeApproachLine([shard],fixture.binding,source,10,{snapEndpoints:{start:true,end:true}}),
   main=joinApproachCoordinates(sections.map(s=>s.coordinates)),parking=followApproachAnchors([shard],fixture.binding,[fixture.source.parking.point,main[0]!],100),
   computed=computeApproachTerminal([parking.coordinates,main],fixture.outline,{trails:[],toOutline:(from,polygon,maximum)=>snapApproachToOutline([shard],from,polygon,10,maximum)?.coordinates});
  expect(source).toEqual(fixture.source.line.coordinates);expect(sections.every(s=>s.mode==='FOLLOW')).toBe(true);
  expect(computed.terminal).toMatchObject({route:'OSM',cut:null});expect(computed.terminal.start).toBeUndefined();
  const walk=terminalLine([parking.coordinates,main,computed.extension!],{...computed.terminal,extensionId:'generated'});
  expect(approachLength(walk)).toBeCloseTo(fixture.expected.lengthMetres,3);
  expect(parking.steps.map(s=>s.edgeId)).toEqual(['osm-way-186466950-8-9','osm-way-186466950-9-10','osm-way-95598984-161-162',
   'osm-way-158708055-6-7','osm-way-158708055-5-6','osm-way-158708055-4-5']);
  let last=-1;
  for(const checkpoint of fixture.expected.checkpoints){const index=walk.findIndex((p,i)=>i>=last&&approachMetres(p,checkpoint.coordinate)<.01);
   expect(index,checkpoint.name).toBeGreaterThanOrEqual(last);expect(index,checkpoint.name).toBeGreaterThanOrEqual(0);last=index;}
  // Interior samples catch chords whose endpoints happen to lie on real ways.
  for(let edge=1;edge<walk.length-1;edge++){const a=walk[edge]!,b=walk[edge+1]!,count=Math.max(1,Math.ceil(approachMetres(a,b)));
   for(let i=0;i<=count;i++){const p:ApproachCoordinate=[a[0]+(b[0]-a[0])*i/count,a[1]+(b[1]-a[1])*i/count];
    expect(nearestApproachEdge(p,shard.edges,.25).distance).toBeLessThan(.25);}}
  expect(approachLength(parking.connectors[0]!.coordinates)).toBeCloseTo(14.082975,3);
  expect(parking.connectors.filter(c=>approachLength(c.coordinates)>.001)).toHaveLength(1);
 });
 it('keeps editor endpoints and only snaps explicitly authorized outer source endpoints',()=>{
  const original=fixture.source.line.coordinates,ordinary=joinApproachCoordinates(routeApproachLine([shard],fixture.binding,original,10).map(s=>s.coordinates)),
   source=joinApproachCoordinates(routeApproachLine([shard],fixture.binding,original,10,{snapEndpoints:{start:true}}).map(s=>s.coordinates));
  expect(ordinary[0]).toEqual(original[0]);expect(ordinary.at(-1)).toEqual(original.at(-1));
  expect(source[0]).not.toEqual(original[0]);expect(source.at(-1)).toEqual(original.at(-1));
  expect(approachMetres(source[0]!,original[0]!)).toBeLessThan(8);
 });
 it('bounds inspected outline geometry even when no boundary crossing is found',()=>{
  expect(()=>snapApproachToOutline([shard],fixture.source.line.coordinates.at(-1)!,fixture.outline,10,100,{maximumOutlineWork:5})).toThrow(/geometry work/);
  expect(()=>snapApproachToOutline([shard],fixture.source.line.coordinates.at(-1)!,fixture.outline,10,100,{maximumOutlineWork:NaN})).toThrow(/work bound/);
 });
 it('cannot join geometrically crossing ways with different original nodes or ignore pedestrian direction',()=>{
  const a:ApproachCoordinate=[0,0],b:ApproachCoordinate=[.0001,0],c:ApproachCoordinate=[.0001,.0002],d:ApproachCoordinate=[.0001,-.0002];
  const network={...shard,bounds:[-.001,-.001,.001,.001] as [number,number,number,number],edges:[
   {edgeId:'first',wayId:'1',fromNode:'1',toNode:'2',nodeIds:['1','2'],coordinates:[a,b],direction:'BOTH' as const,tags:{highway:'path'}},
   {edgeId:'crossing',wayId:'2',fromNode:'3',toNode:'4',nodeIds:['3','4'],coordinates:[d,c],direction:'BOTH' as const,tags:{highway:'path'}}]};
  const polygon:SectorPolygon={type:'Polygon',coordinates:[[[0,.0001],[.0002,.0001],[.0002,.0003],[0,.0003],[0,.0001]]]};
  expect(snapApproachToOutline([network],a,polygon,10,100)).toBeUndefined();
  network.edges[1]={...network.edges[1]!,fromNode:'2',nodeIds:['2','4'],coordinates:[b,c],direction:'BACKWARD' as 'BOTH',tags:{highway:'path','oneway:foot':'-1'}};
  expect(snapApproachToOutline([network],a,polygon,10,100)).toBeUndefined();
 });
});
