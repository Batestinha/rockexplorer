import {describe,expect,it,vi} from 'vitest';
import type {Map as LibreMap} from 'maplibre-gl';
import {buildMapNodesV1,isGymGroup,type HierarchyPlace} from '../src/map/hierarchy.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {placeLayout} from '../src/map/marker-layout.js';
import {activateGymGroup} from '../src/map/gym-group-interaction.js';

const gym=(id:string,lng:number,lat=38):HierarchyPlace&{lifecycle:string}=>({placeId:id,parentPlaceId:null,name:id,kind:'CLIMBING_FACILITY',location:{coordinates:[lng,lat]},lifecycle:'DEVELOPMENT_ADVANCED'});
const places=[gym('a',-9),gym('b',-9.006)];
describe('gym-only map groups',()=>{
 it('collapses overlapping gyms, leaves natural pins separate, and splits at a useful zoom',()=>{
  const boulder={...gym('rock',-9.003),kind:'BOULDER' as const};
  const nodes=buildMapNodesV1([...places,boulder],11),group=nodes.find(isGymGroup)!;
  expect(nodes).toHaveLength(2);expect(nodes.some(node=>node.kind==='PLACE'&&node.placeId==='rock')).toBe(true);
  expect(group.children.map(child=>child.placeId)).toEqual(['a','b']);expect(group.immediateMemberCount).toBe(2);
  expect(group.nextExpansionZoom).toBe(13);
  expect(buildMapNodesV1(places,group.nextExpansionZoom!)).toHaveLength(2);
  expect(buildMapNodesV1([...places].reverse(),11)).toEqual(buildMapNodesV1(places,11));
  expect(buildMapNodesV1([places[0]!],11)[0]).toMatchObject({kind:'PLACE',placeId:'a'});
 });
 it('bounds a chain of overlaps and keeps exact counts through, filters, and a closed parent',()=>{
  const gyms=[gym('a',-9),gym('b',-9.006),gym('c',-9.012)].map(p=>({...p,parentPlaceId:'region'}));
  const region={...gym('region',-9),kind:'REGION' as const,labelPoint:{coordinates:[-9,38] as [number,number]}};
  // A gym stays apart from the natural hierarchy in the shared collision pass (its family table).
  const nodes=buildMapNodesV1([region,...gyms],12);
  expect(nodes.find(isGymGroup)).toMatchObject({immediateMemberCount:2,underlyingPlaceCount:2});
  expect(nodes.filter(n=>n.kind==='PLACE'&&n.placeId!=='region')).toHaveLength(1);
  expect(nodes.find(node=>node.kind==='PLACE'&&node.placeId==='region')).toMatchObject({underlyingPlaceCount:1});
  expect(buildMapNodesV1([gyms[0]!,gyms[2]!],12).every(node=>node.kind==='PLACE')).toBe(true);
 });
 it('keeps Lisbon gym pairs together and on their centroids through a fractional zoom round trip',()=>{
  // Approximate screen positions from the close Lisbon view. The two
  // eastern pairs used to exchange members and push a badge over the river.
  const start=10.4,scale=512*2**start/360,latitude=38.74;
  const scaleY=scale/Math.cos(latitude*Math.PI/180);
  const city=[[746,315],[803,325],[831,362],[835,403],[777,410],[803,411],[731,473],[656,435]]
    .map(([x,y],i)=>gym(String(i),-9.14+(x!-800)/scale,latitude-(y!-400)/scaleY));
  let zoom=start;
  const map={getZoom:()=>zoom,getContainer:()=>({clientWidth:1750,clientHeight:938}),
    project:([x,y]:[number,number])=>({x:800+(x+9.14)*scale*2**(zoom-start),y:400+(latitude-y)*scaleY*2**(zoom-start)})} as Parameters<typeof placeLayout>[0];
  const frames=[0,1,2,1,0].map(step=>{
   zoom=start-step/3;
   const data=placeLayout(map,hierarchyFeatures(city,undefined,zoom,()=>({priority:1,color:'blue',iconId:'gym'})));
   for(const f of data.features)expect(f.properties?.groupOffset).toEqual([0,0]);
   return data;
  });
  expect(frames[3]).toEqual(frames[1]);
  expect(frames[4]).toEqual(frames[0]);
  let previous:string[][]=[];
  for(let n=0;n<=36;n++){
   const z=11.5-n/12;
   const nodes=buildMapNodesV1(n%2?[...city].reverse():city,z);
   const sets=nodes.map(node=>node.kind==='PLACE'?[node.placeId]:node.children.map(c=>c.placeId));
   expect(sets.flat().sort()).toEqual(city.map(g=>g.placeId));
   for(const group of previous)expect(sets.some(set=>group.every(id=>set.includes(id)))).toBe(true);
   previous=sets;
  }
 });
 it('keeps coincident gyms selectable at maximum zoom and wraps the date line',()=>{
  const coincident=buildMapNodesV1([gym('a',-9),gym('b',-9)],22)[0]!;
  expect(coincident).toMatchObject({kind:'COUNT_GROUP',nextExpansionZoom:null,immediateMemberCount:2});
  const wrapped=buildMapNodesV1([gym('a',179.999),gym('b',-179.999)],10)[0]!;
  expect(wrapped.immediateMemberCount).toBe(2);expect(Math.abs(wrapped.point[0])).toBeCloseTo(180);
 });
 it('renders groups with their own count sprite and restores individual artwork after zooming',()=>{
  const appearance=()=>({priority:300,color:'#087f8c',iconId:'gym-with-gear'});
  const grouped=hierarchyFeatures(places,undefined,11,appearance).features;
  expect(grouped).toHaveLength(1);expect(grouped[0]!.properties).toMatchObject({kind:'CLIMBING_FACILITY',nodeKind:'COUNT_GROUP',count:2,iconId:'rockexplorer-group:gym:2:0:b0s0t0u24'});
  // Gyms that record no facilities ring grey; a bouldering or roped gym counts towards bouldering or sport (user, 2026-11-12).
  expect(hierarchyFeatures(places,undefined,13,appearance).features.map(f=>f.properties?.iconId)).toEqual(['gym-with-gear','gym-with-gear']);
 });
 it('zooms a painted group, ignores stale filtered members, and chooses coincident gyms',()=>{
  let current=places,zoom=11;
  const key=()=>buildMapNodesV1(current,zoom)[0]!.key,choose=vi.fn(),easeTo=vi.fn();
  const map={getLayer:()=>({}),queryRenderedFeatures:()=>[{properties:{nodeKey:key()}}],getZoom:()=>zoom,easeTo,
    getCanvas:()=>({clientWidth:1200,clientHeight:800}),getBearing:()=>0,
    getBounds:()=>({getWest:()=>-10,getSouth:()=>37,getEast:()=>-8,getNorth:()=>39})} as unknown as LibreMap;
  expect(activateGymGroup(map,[0,0],current,choose)).toBe(true);expect(easeTo).toHaveBeenCalledWith(expect.objectContaining({zoom:13}));expect(choose).not.toHaveBeenCalled();
  easeTo.mockClear();activateGymGroup(map,[0,0],[current[0]!],choose);expect(easeTo).not.toHaveBeenCalled();expect(choose).not.toHaveBeenCalled();
  current=[gym('a',-9),gym('b',-9)];zoom=22;
  activateGymGroup(map,[0,0],current,choose);expect(choose).toHaveBeenCalledWith(expect.objectContaining({immediateMemberCount:2,nextExpansionZoom:null}));
 });
});
