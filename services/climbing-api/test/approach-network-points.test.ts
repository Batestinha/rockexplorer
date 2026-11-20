import {createHash} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {ImportApproachNetwork} from '../src/approach-network-client.js';
import {canonicalJson} from '../../../src/map/canonical-json.js';
import type {ApproachCoordinate,ApproachNetworkManifest,ApproachNetworkShard} from '../../../src/climbing/approach-network.js';

// 11-20, Serra de Sintra: the parking road check asked the routing selection (a 5 km halo of shards) for the nearest way.
// Around Sintra that halo is nine dense shards, over the routing graph's one-million-coordinate bound, and the refusal was
// read as "no way within 1 km" for Place P1, which lies on the EN247-3. A point lookup reads only the shards within its radius.
const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const P1:ApproachCoordinate=[-9.4195,38.778389];
let next=1;
const edge=(id:string,coordinates:ApproachCoordinate[],highway:string)=>{const way=String(next++),a=String(next++),b=String(next++);
  return {edgeId:id,wayId:way,fromNode:a,toNode:b,nodeIds:[a,b],coordinates,direction:'BOTH' as const,tags:{highway}};};
const shard=(shardId:string,bounds:[number,number,number,number],edges:ApproachNetworkShard['edges']):ApproachNetworkShard=>
  ({schemaVersion:1,contract:'topomare.rockdev.approach-network-shard.v1',releaseId:'osm-test',shardId,bounds,edges});
function fixture(events:unknown[]=[]){
  const near=shard('sintra',[-9.4375,38.75,-9.375,38.8125],[edge('en247',[[-9.4196,38.7784],[-9.4190,38.7790]],'secondary'),edge('trail',[[-9.4150,38.7800],[-9.4140,38.7810]],'path')]);
  // 3 km east: inside the routing halo, outside a 1 km point lookup.
  const far=shard('dense-east',[-9.375,38.75,-9.3125,38.8125],[edge('far',[[-9.37,38.78],[-9.36,38.78]],'residential')]);
  const bytes=new Map([near,far].map(s=>[s.shardId,Buffer.from(JSON.stringify(s))]));
  const manifest:ApproachNetworkManifest={schemaVersion:1,contract:'topomare.rockdev.approach-network.v1',releaseId:'osm-test',createdAt:'2026-10-22T20:21:33Z',
    source:{kind:'OSM_HIGHWAY',snapshot:'s',sha256:'a'.repeat(64),license:'ODbL-1.0',attribution:'© OpenStreetMap contributors'},
    shards:[near,far].map(s=>({shardId:s.shardId,bounds:s.bounds,sha256:hash(bytes.get(s.shardId)!),byteSize:bytes.get(s.shardId)!.length,path:`approach-network/${s.shardId}.json`}))};
  const binding={releaseId:'osm-test',manifestSha256:hash(canonicalJson(manifest))};
  const source={current:vi.fn(async()=>binding),manifest:vi.fn(async()=>({manifest,sha256:binding.manifestSha256})),shard:vi.fn(async(_r:string,id:string)=>bytes.get(id)!)};
  return {source,network:new ImportApproachNetwork(source,e=>events.push(e))};
}
describe('the parking road check reads only the shards within its radius (Serra de Sintra, 11-20)',()=>{
  it('finds the road a parking stands on, fetching only the shard under it',async()=>{
    const events:unknown[]=[],{source,network}=fixture(events),points=await network.forPoints([P1],1000);expect(events).toEqual([]);
    expect(points!.holds(P1)).toBe(true);
    expect(points!.nearest(P1,1000,true)).toMatchObject({highway:'secondary',distanceMetres:expect.any(Number)});
    expect(points!.nearest(P1,1000,true)!.distanceMetres).toBeLessThan(10);
    expect(points!.nearest(P1,1000,false)!.distanceMetres).toBeLessThan(10);
    expect(source.shard.mock.calls.map(c=>c[1])).toEqual(['sintra']);
  });
  it('says nothing about a point whose shard it does not hold, and finds nothing beyond the radius',async()=>{
    const {network}=fixture(),points=await network.forPoints([],1000);
    expect(points!.holds(P1)).toBe(false);expect(points!.nearest(P1,1000,false)).toBeUndefined();
    const lonely:ApproachCoordinate=[-9.44,38.7605],held=await network.forPoints([lonely],1000);
    expect(held!.holds(lonely)).toBe(true);expect(held!.nearest(lonely,1000,false)).toBeUndefined();
  });
  it('releases its caches when asked, and answers the same after re-reading (memory gate, 11-20)',async()=>{
    const {source,network}=fixture(),first=await network.forPoints([P1],1000);
    const answer=first!.nearest(P1,1000,true);expect(source.shard).toHaveBeenCalledTimes(1);
    const internals=network as unknown as {shards:Map<string,unknown>;prepared:Map<string,unknown>;answers:Map<string,unknown>};
    expect(internals.shards.size).toBe(1);
    network.releaseCaches();
    expect([internals.shards.size,internals.prepared.size,internals.answers.size]).toEqual([0,0,0]);
    const second=await network.forPoints([P1],1000);
    expect(source.shard).toHaveBeenCalledTimes(2);expect(second!.nearest(P1,1000,true)).toEqual(answer);
  });
});
